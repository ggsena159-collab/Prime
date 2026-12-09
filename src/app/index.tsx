import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const SUPABASE_URL = 'https://zpikjyuaurxfncgygurc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_FBOEtzeALnQ8BC74meBPmA_X1oVR5ys';
const STORAGE_KEY_MEMBROS = '@tesourariafilhosdeadonia_2928_membros_mensalidade';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

type TipoMovimento = 'entrada' | 'saida';
type FiltroTipo = 'todos' | TipoMovimento;

const CATEGORIAS_ENTRADA = ['MENSALIDADE', 'TRONCO', 'DOAÇÃO', 'OUTROS'] as const;
const CATEGORIAS_SAIDA = ['ÁGUA', 'ENERGIA', 'MANUTENÇÃO', 'OUTROS'] as const;
const TODAS_CATEGORIAS = Array.from(
  new Set([...CATEGORIAS_ENTRADA, ...CATEGORIAS_SAIDA])
);

interface AnexoComprovante {
  uri: string;
  nome: string;
  isImagem: boolean;
}

interface Lancamento {
  id: string;
  descricao: string;
  categoria: string;
  valor: number;
  tipo: TipoMovimento;
  dataBr: string;
  dataIso: string;
  comprovante?: AnexoComprovante;
}

interface LinhaLancamentoDb {
  id: string;
  descricao: string;
  categoria: string;
  valor: number | string;
  tipo: TipoMovimento;
  data_br: string;
  data_iso: string;
  comprovante_url: string | null;
  comprovante_nome: string | null;
  comprovante_is_imagem: boolean | null;
}

function obterDataHojeIso(): string {
  const hoje = new Date();
  const ano = hoje.getFullYear();
  const mes = String(hoje.getMonth() + 1).padStart(2, '0');
  const dia = String(hoje.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

function obterMesAtualIso(): string {
  return obterDataHojeIso().slice(0, 7);
}

function isoParaBr(dataIso: string): string {
  const partes = dataIso.split('-');
  if (partes.length !== 3) return dataIso;
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

function brParaIso(dataBr: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dataBr.trim());
  if (!match) return null;

  const dia = Number(match[1]);
  const mes = Number(match[2]);
  const ano = Number(match[3]);

  if (
    !Number.isInteger(dia) ||
    !Number.isInteger(mes) ||
    !Number.isInteger(ano) ||
    ano < 1900 ||
    ano > 2100 ||
    mes < 1 ||
    mes > 12 ||
    dia < 1 ||
    dia > 31
  ) {
    return null;
  }

  const dataTeste = new Date(ano, mes - 1, dia);
  if (
    dataTeste.getFullYear() !== ano ||
    dataTeste.getMonth() !== mes - 1 ||
    dataTeste.getDate() !== dia
  ) {
    return null;
  }

  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

function parseValorPtBr(texto: string): number {
  return Number(texto.replace(/\s/g, '').replace(/\./g, '').replace(',', '.'));
}

function formatarMoeda(valor: number): string {
  return valor.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

const NOMES_MESES = [
  'JANEIRO',
  'FEVEREIRO',
  'MARÇO',
  'ABRIL',
  'MAIO',
  'JUNHO',
  'JULHO',
  'AGOSTO',
  'SETEMBRO',
  'OUTUBRO',
  'NOVEMBRO',
  'DEZEMBRO',
] as const;

function obterMesPorExtenso(dataIso: string): string {
  const partes = dataIso.split('-');
  const mesNum = Number(partes[1]);
  if (!mesNum || mesNum < 1 || mesNum > 12) return '';
  return NOMES_MESES[mesNum - 1];
}
const VALOR_MENSALIDADE_PADRAO = 130;

function normalizarNome(nome: string): string {
  return nome
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function correspondeAoMembro(descricaoTexto: string, alvoNormalizado: string): boolean {
  const descNorm = normalizarNome(descricaoTexto);
  if (!descNorm || !alvoNormalizado) return false;
  if (descNorm === alvoNormalizado) return true;

  // Escapa caracteres especiais de regex e exige fronteira de palavra/início/fim
  const escapado = alvoNormalizado.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(^|\\s)${escapado}(\\s|$)`, 'i');
  return regex.test(descNorm);
}
function obterUltimoDiaDoMes(ano: number, mes: number): number {
  return new Date(ano, mes, 0).getDate();
}

function mesJaFechouOuUltimoDia(ano: number, mes: number): boolean {
  const hoje = new Date();
  const anoAtual = hoje.getFullYear();
  const mesAtual = hoje.getMonth() + 1;
  const diaAtual = hoje.getDate();

  if (ano < anoAtual) return true;
  if (ano > anoAtual) return false;
  if (mes < mesAtual) return true;
  if (mes > mesAtual) return false;

  // No mês corrente, ativa automaticamente no último dia do mês
  return diaAtual >= obterUltimoDiaDoMes(ano, mes);
}

function listarMesesEncerrados(inicioIso?: string): string[] {
  const hoje = new Date();
  const anoAtual = hoje.getFullYear();
  const mesAtual = hoje.getMonth() + 1;

  let anoCursor = anoAtual;
  let mesCursor = 1;

  if (inicioIso) {
    const [anoStr, mesStr] = inicioIso.split('-');
    const a = Number(anoStr);
    const m = Number(mesStr);
    if (a >= 2020 && m >= 1 && m <= 12) {
      anoCursor = a;
      mesCursor = m;
    }
  }

  const meses: string[] = [];
  while (
    anoCursor < anoAtual ||
    (anoCursor === anoAtual && mesCursor <= mesAtual)
  ) {
    if (mesJaFechouOuUltimoDia(anoCursor, mesCursor)) {
      meses.push(`${anoCursor}-${String(mesCursor).padStart(2, '0')}`);
    }
    mesCursor += 1;
    if (mesCursor > 12) {
      mesCursor = 1;
      anoCursor += 1;
    }
  }

  return meses;
}

const STORAGE_AJUSTES_ATRASO = '@tesouraria_ajustes_atraso_v1';
const STORAGE_TUTORIAL_VISTO = '@tesouraria_tutorial_visto_v1';
const PASSOS_TUTORIAL_TESOUREIRO = [
  {
    titulo: '1. Acesso do Tesoureiro',
    texto:
      'Sem login o app fica em modo leitura. Toque em "Login Tesoureiro" e entre com seu e-mail e senha para liberar lançamentos, edições e controle de mensalidades.',
  },
  {
    titulo: '2. Receita Inicial e Saldo',
    texto:
      'No card principal, toque em "Receita Inicial" para definir o valor base em caixa. Todas as entradas e saídas atualizam o saldo e o resumo por categoria em tempo real.',
  },
  {
    titulo: '3. Lançamentos e Comprovantes',
    texto:
      'Escolha "+ Entrada" ou "- Saída", selecione a categoria, informe valor e data (DD/MM/AAAA). Você pode anexar foto da câmara, imagem da galeria ou PDF antes de registar.',
  },
  {
    titulo: '4. Mensalidades e Atrasados (R$ 130,00)',
    texto:
      'Na categoria MENSALIDADE, gerencie a lista de "Pagadores", acompanhe "Quem Pagou" no mês (AAAA-MM) e use "Atrasados" ou "Ver Atrasados" para lançar, ajustar, quitar ou zerar pendências.',
  },
  {
    titulo: '5. Recibos, Histórico e Prestação de Contas',
    texto:
      'Filtre lançamentos por dia, mês, ano ou tipo. Toque em um lançamento para editar, abrir comprovante ou "Gerar / Partilhar Recibo", e use "Partilhar Prestação de Contas" para enviar o resumo.',
  },
] as const;

type AjustesMembroMensalidade = {
  mesInicio?: string; // formato 'AAAA-MM' (ex.: '2026-01')
  mesesAtrasoExtras?: number; // quantidade de meses anteriores já em atraso
};

function formatarMesAnoLabel(mesAnoIso: string): string {
  const [ano, mes] = mesAnoIso.split('-');
  const idx = Number(mes) - 1;
  const nomeMes = NOMES_MESES[idx] || mes;
  return `${nomeMes}/${ano}`;
}

function montarTextoRecibo(params: {
  nomeIrmao: string;
  mesReferencia: string;
  dataPagamento: string;
  valor: number;
}): string {
  const nomeFormatado = params.nomeIrmao.trim().toUpperCase() || 'NÃO INFORMADO';
  const mesFormatado = params.mesReferencia.trim().toUpperCase() || 'NÃO INFORMADO';

  return [
    'A∴R∴L∴S∴ FILHOS DE ADONAI Nº 2928',
    'TESOURARIA',
    '━━━━━━━━━━━━━━━━━━━━━━',
    'RECIBO DE MENSALIDADE',
    '━━━━━━━━━━━━━━━━━━━━━━',
    '',
    `IRMÃO: ${nomeFormatado}`,
    `MÊS REFERENTE: ${mesFormatado}`,
    `VALOR PAGO: ${formatarMoeda(params.valor)}`,
    `DATA PAGAMENTO: ${params.dataPagamento}`,
    '',
    'Recebemos a importância acima discriminada referente à mensalidade.',
    '',
    'A∴R∴L∴S∴ Filhos de Adonai nº 2928',
  ].join('\n');
}

function pareceImagem(nomeOuUri: string, mimeType?: string): boolean {
  if (mimeType?.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|heic|gif)$/i.test(nomeOuUri);
}

async function abrirComprovanteExterno(uri?: string) {
  if (!uri) {
    Alert.alert('Comprovante indisponível', 'Nenhum link de comprovante encontrado.');
    return;
  }

  try {
    const suportado = await Linking.canOpenURL(uri);
    if (!suportado && Platform.OS !== 'web') {
      Alert.alert(
        'Não foi possível abrir',
        'Nenhum aplicativo compatível foi encontrado para abrir este comprovante.'
      );
      return;
    }
    await Linking.openURL(uri);
  } catch {
    Alert.alert('Erro ao abrir', 'Não foi possível abrir o comprovante externo.');
  }
}

async function enviarComprovanteParaBucket(
  anexo: AnexoComprovante,
  registroId: string
): Promise<string> {
  if (anexo.uri.startsWith('http://') || anexo.uri.startsWith('https://')) {
    return anexo.uri;
  }

  let corpoUpload: Uint8Array | ArrayBuffer | null = null;

  try {
    const resposta = await fetch(anexo.uri);
    const buffer = await resposta.arrayBuffer();
    if (buffer && buffer.byteLength > 0) {
      corpoUpload = buffer;
    }
  } catch {
    corpoUpload = null;
  }

  if (!corpoUpload && Platform.OS !== 'web') {
    const arquivoLocal = new File(anexo.uri);
    corpoUpload = await arquivoLocal.bytes();
  }

  if (!corpoUpload || corpoUpload.byteLength < 20) {
    throw new Error(
      'Não foi possível ler o PDF ou arquivo selecionado. Tente selecionar o arquivo novamente.'
    );
  }

  const extensaoMatch = /\.([a-zA-Z0-9]+)$/.exec(anexo.nome);
  const extensao = extensaoMatch
    ? extensaoMatch[1].toLowerCase()
    : anexo.isImagem
      ? 'jpg'
      : 'pdf';

  const caminhoArquivo = `lancamentos/${registroId}_${Date.now()}.${extensao}`;

  const contentType = anexo.isImagem
    ? extensao === 'png'
      ? 'image/png'
      : extensao === 'webp'
        ? 'image/webp'
        : 'image/jpeg'
    : 'application/pdf';

  const { error } = await supabase.storage
    .from('comprovantes')
    .upload(caminhoArquivo, corpoUpload, {
      contentType,
      upsert: true,
    });

  if (error) {
    throw error;
  }

  const { data } = supabase.storage
    .from('comprovantes')
    .getPublicUrl(caminhoArquivo);

  return data.publicUrl;
}

function mapearLancamentoDb(row: LinhaLancamentoDb): Lancamento {
  return {
    id: row.id,
    descricao: row.descricao,
    categoria: row.categoria,
    valor: Number(row.valor),
    tipo: row.tipo,
    dataBr: row.data_br,
    dataIso: row.data_iso,
    comprovante: row.comprovante_url
      ? {
          uri: row.comprovante_url,
          nome: row.comprovante_nome || 'comprovante',
          isImagem: Boolean(row.comprovante_is_imagem),
        }   
      : undefined,
  };
}

export default function HomeScreen() {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const inputMembroRef = useRef<any>(null);
  

  const [emailSessao, setEmailSessao] = useState<string | null>(null);
  const [mostrarLogin, setMostrarLogin] = useState(false);
  const [emailLogin, setEmailLogin] = useState('ggsena.159@gmail.com');
  const [senhaLogin, setSenhaLogin] = useState('');
  const [aAutenticar, setAAutenticar] = useState(false);

  const isTesoureiro =
  Boolean(emailSessao) &&
  emailSessao?.trim().toLowerCase() === 'ggsena.159@gmail.com';
  const podeEditar = isTesoureiro;

  const [receitaInicial, setReceitaInicial] = useState<number>(0);
  const [editandoReceitaInicial, setEditandoReceitaInicial] = useState(false);
  const [receitaInicialTexto, setReceitaInicialTexto] = useState('0,00');
  const [lancamentos, setLancamentos] = useState<Lancamento[]>([]);
  const [aCarregar, setACarregar] = useState(true);

  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [tipo, setTipo] = useState<TipoMovimento>('entrada');
  const [categoria, setCategoria] = useState<string>('MENSALIDADE');
  const [descricao, setDescricao] = useState('');
  const [valorTexto, setValorTexto] = useState('');
  const [dataTexto, setDataTexto] = useState(() => isoParaBr(obterDataHojeIso()));
  const [comprovante, setComprovante] = useState<AnexoComprovante | null>(null);
  const [urlComprovanteExistente, setUrlComprovanteExistente] = useState<
    string | null
  >(null);

  // Estados para o menu editável de membros na categoria MENSALIDADE
  const [membrosMensalidade, setMembrosMensalidade] = useState<string[]>([]);
  const [membroSelecionado, setMembroSelecionado] = useState<string | null>(null);
  const [novoNomeMembro, setNovoNomeMembro] = useState('');
  const [indiceEditandoMembro, setIndiceEditandoMembro] = useState<number | null>(
    null
  );
  const [abaMensalidade, setAbaMensalidade] = useState<
    'cadastro' | 'status_mes' | 'atrasados'
  >('cadastro');
  const [mesRefMensalidade, setMesRefMensalidade] = useState<string>(() =>
    obterDataHojeIso().slice(0, 7)
  );
  const [ajustesAtrasoMembros, setAjustesAtrasoMembros] = useState<
    Record<string, AjustesMembroMensalidade>
  >({});
  const [membroAjusteAberto, setMembroAjusteAberto] = useState<string | null>(
    null
  );
  const [mesInicioInput, setMesInicioInput] = useState<string>('2026-01');
  const [mesesExtrasInput, setMesesExtrasInput] = useState<string>('0');
  const [membroAtrasoNome, setMembroAtrasoNome] = useState('');
  const [qtdMesesAtrasoInput, setQtdMesesAtrasoInput] = useState('1');
  const [mesInicioAtrasoInput, setMesInicioAtrasoInput] = useState('2026-01');
  const [mostrarSeletorPagadoresAtraso, setMostrarSeletorPagadoresAtraso] =
    useState(false);
  const [itemVisualizando, setItemVisualizando] = useState<Lancamento | null>(
    null
  );
  const [mostrarModalAtrasados, setMostrarModalAtrasados] = useState(false);
  const [filtroTipo, setFiltroTipo] = useState<FiltroTipo>('todos');
  const [pesquisaDia, setPesquisaDia] = useState('');
  const [pesquisaMes, setPesquisaMes] = useState('');
  const [pesquisaAno, setPesquisaAno] = useState('');
  const [filtroAplicado, setFiltroAplicado] = useState({
    dia: '',
    mes: '',
    ano: '',
  });
  const [mostrarModalTutorial, setMostrarModalTutorial] = useState(false);
  const [passoTutorialAtual, setPassoTutorialAtual] = useState(0);
  const [valoresMensalidadeMembro, setValoresMensalidadeMembro] = useState<
  Record<string, number>
>({});
  const [membroValorAberto, setMembroValorAberto] = useState<string | null>(null);
  const [valorMensalInput, setValorMensalInput] = useState<string>('');
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_TUTORIAL_VISTO)
      .then((visto) => {
        if (visto !== 'true') {
          setPassoTutorialAtual(0);
          setMostrarModalTutorial(true);
        }
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
  AsyncStorage.getItem('@tesouraria_valores_mensalidade_membro')
    .then((raw) => {
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        setValoresMensalidadeMembro(parsed);
      }
    })
    .catch(() => {});
}, []);

  useEffect(() => {
  AsyncStorage.setItem(
    '@tesouraria_valores_mensalidade_membro',
    JSON.stringify(valoresMensalidadeMembro)
  ).catch(() => {});
}, [valoresMensalidadeMembro]);

  async function concluirOuFecharTutorial() {
    setMostrarModalTutorial(false);
    setPassoTutorialAtual(0);
    try {
      await AsyncStorage.setItem(STORAGE_TUTORIAL_VISTO, 'true');
    } catch {}
  }

  function abrirTutorialManual() {
    setPassoTutorialAtual(0);
    setMostrarModalTutorial(true);
  }
async function definirValorMensalidadeMembro(
  nomeMembro: string,
  novoValor: number | string | null | undefined
): Promise<void> {
  const chave = nomeMembro.trim();
  if (!chave) return;

  const numeroLimpo =
    typeof novoValor === 'string'
      ? Number(novoValor.replace(/\s+/g, '').replace(',', '.').trim())
      : Number(novoValor);

  const valorValido =
    novoValor !== null &&
    novoValor !== undefined &&
    String(novoValor).trim() !== '' &&
    Number.isFinite(numeroLimpo) &&
    numeroLimpo > 0;

  const atualizado: Record<string, number> = { ...valoresMensalidadeMembro };

  if (!valorValido || numeroLimpo === VALOR_MENSALIDADE_PADRAO) {
    delete atualizado[chave];
  } else {
    atualizado[chave] = Math.round(numeroLimpo * 100) / 100;
  }

  setValoresMensalidadeMembro(atualizado);

  try {
    await AsyncStorage.setItem(
      '@tesouraria_valores_mensalidade_membro',
      JSON.stringify(atualizado)
    );
  } catch {
    Alert.alert(
      'Aviso',
      'Não foi possível salvar o valor personalizado no dispositivo.'
    );
  }
}
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY_MEMBROS)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setMembrosMensalidade(
            parsed.filter((item): item is string => typeof item === 'string')
          );
        }
      })
      .catch(() => {});
  }, []);

  async function carregarMembrosEAjustesNuvem() {
    try {
      const [membrosRes, ajustesRes] = await Promise.all([
        supabase
          .from('membros_mensalidade')
          .select('nome, ordem')
          .order('ordem', { ascending: true })
          .order('id', { ascending: true }),
        supabase
          .from('ajustes_atraso_mensalidade')
          .select('nome_membro, mes_inicio, meses_atraso_extras'),
      ]);

      if (!membrosRes.error && Array.isArray(membrosRes.data)) {
      const nomes = membrosRes.data
         .map((row) => row.nome)
         .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
         .map((n) => n.trim())
         .sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
setMembrosMensalidade(nomes);
await AsyncStorage.setItem(STORAGE_KEY_MEMBROS, JSON.stringify(nomes));
      }

      if (!ajustesRes.error && Array.isArray(ajustesRes.data)) {
        const mapaAjustes: Record<string, AjustesMembroMensalidade> = {};
        for (const row of ajustesRes.data) {
          if (row.nome_membro) {
            mapaAjustes[row.nome_membro] = {
              mesInicio: row.mes_inicio || undefined,
              mesesAtrasoExtras: Number(row.meses_atraso_extras) || 0,
            };
          }
        }
        setAjustesAtrasoMembros(mapaAjustes);
        await AsyncStorage.setItem(
          STORAGE_AJUSTES_ATRASO,
          JSON.stringify(mapaAjustes)
        );
      }
    } catch {
      // Mantém dados locais carregados do AsyncStorage em caso de falha de rede
    }
  }

  async function sincronizarListaMembrosNuvem(novaLista: string[]) {
    if (!isTesoureiro) return;
    const listaOrdenada = [...novaLista]
  .map((n) => n.trim())
  .filter((n) => n.length > 0)
  .sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
    const { data: existentes, error: selectError } = await supabase
  .from('membros_mensalidade')
  .select('nome');

if (selectError) {
  throw selectError;
}

const nomesExistentes = (existentes ?? []).map((row) => row.nome);
const nomesRemovidos = nomesExistentes.filter(
  (nomeExistente) => !listaOrdenada.includes(nomeExistente)
);

if (nomesRemovidos.length > 0) {
  const { error: deleteError } = await supabase
    .from('membros_mensalidade')
    .delete()
    .in('nome', nomesRemovidos);

  if (deleteError) {
    throw deleteError;
  }
}

if (listaOrdenada.length > 0) {
  const registros = listaOrdenada.map((nome, idx) => ({
    nome,
    ordem: idx,
    atualizado_em: new Date().toISOString(),
  }));

  const { error: upsertError } = await supabase
    .from('membros_mensalidade')
    .upsert(registros, { onConflict: 'nome' });

  if (upsertError) {
    throw upsertError;
  }
}
  }

  async function sincronizarAjusteMembroNuvem(
    nomeMembro: string,
    ajuste: AjustesMembroMensalidade
  ) {
    if (!isTesoureiro) return;

    const { error } = await supabase
      .from('ajustes_atraso_mensalidade')
      .upsert({
        nome_membro: nomeMembro,
        mes_inicio: ajuste.mesInicio || null,
        meses_atraso_extras: Math.max(0, Math.floor(ajuste.mesesAtrasoExtras || 0)),
        atualizado_em: new Date().toISOString(),
      });

    if (error) {
      throw error;
    }
  }

  async function salvarListaMembros(novaLista: string[]) {
    if (!isTesoureiro) {
      Alert.alert(
        'Acesso restrito',
        'Apenas o tesoureiro logado pode alterar a lista de pagadores.'
      );
      return;
    }

    setMembrosMensalidade(novaLista);
    try {
      await AsyncStorage.setItem(STORAGE_KEY_MEMBROS, JSON.stringify(novaLista));
      await sincronizarListaMembrosNuvem(novaLista);
    } catch {
      Alert.alert(
        'Aviso',
        'Lista salva no dispositivo, mas falhou ao sincronizar com a nuvem.'
      );
    }
  }
useEffect(() => {
    AsyncStorage.getItem(STORAGE_AJUSTES_ATRASO)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          setAjustesAtrasoMembros(parsed);
        }
      })
      .catch(() => {});
  }, []);

async function salvarAjusteMembro(nomeMembro: string) {
    if (!isTesoureiro) {
      Alert.alert(
        'Acesso restrito',
        'Apenas o tesoureiro logado pode ajustar atrasos ou mês inicial.'
      );
      return;
    }

    const mesLimpo = mesInicioInput.trim();
    const validoMes = /^\d{4}-(0[1-9]|1[0-2])$/.test(mesLimpo);

    if (mesLimpo && !validoMes) {
      Alert.alert(
        'Mês inválido',
        'Use o formato AAAA-MM com mês de 01 a 12 (ex.: 2026-08).'
      );
      return;
    }

    const extrasNum = Math.max(0, Math.floor(Number(mesesExtrasInput) || 0));

  const novoAjuste: AjustesMembroMensalidade = {
      mesInicio: validoMes ? mesLimpo : '2026-01',
      mesesAtrasoExtras: extrasNum,
    };

    const atualizado: Record<string, AjustesMembroMensalidade> = {
      ...ajustesAtrasoMembros,
      [nomeMembro]: novoAjuste,
    };

    setAjustesAtrasoMembros(atualizado);
    setMembroAjusteAberto(null);

    try {
      await AsyncStorage.setItem(
        STORAGE_AJUSTES_ATRASO,
        JSON.stringify(atualizado)
      );
      await sincronizarAjusteMembroNuvem(nomeMembro, novoAjuste);
    } catch {
      Alert.alert(
        'Aviso',
        'Ajuste salvo localmente, mas falhou ao sincronizar com a nuvem.'
      );
    }
  }
    
  function abrirAjusteMembro(nomeMembro: string) {
    if (!isTesoureiro) return;
    const atual = ajustesAtrasoMembros[nomeMembro] || {};
    setMembroAjusteAberto(nomeMembro);
    setMesInicioInput(atual.mesInicio || '2026-01');
    setMesesExtrasInput(String(atual.mesesAtrasoExtras ?? 0));
  }
  async function adicionarMembroAtrasado() {
    if (!isTesoureiro) {
      Alert.alert(
        'Acesso restrito',
        'Apenas o tesoureiro logado pode adicionar membros em atraso.'
      );
      return;
    }

    const nomeDigitado = membroAtrasoNome.trim();
    if (!nomeDigitado) {
      Alert.alert('Atenção', 'Informe o nome do membro que está em atraso.');
      return;
    }

    const qtdMeses = Math.max(
      1,
      Math.floor(Number(qtdMesesAtrasoInput.replace(',', '.')) || 0)
    );
    if (!qtdMeses || qtdMeses < 1) {
      Alert.alert('Atenção', 'Informe uma quantidade de meses válida (mínimo 1).');
      return;
    }

    const mesInicioLimpo = mesInicioAtrasoInput.trim();
    const mesInicioValido = /^\d{4}-(0[1-9]|1[0-2])$/.test(mesInicioLimpo)
      ? mesInicioLimpo
      : '2026-01';

    const membroExistente = membrosMensalidade.find(
      (m) => normalizarNome(m) === normalizarNome(nomeDigitado)
    );
    const nomeFinal = membroExistente || nomeDigitado;

    if (!membroExistente) {
      const listaMembrosAtualizada = [...membrosMensalidade, nomeFinal];
      await salvarListaMembros(listaMembrosAtualizada);
    }

    const ajusteAnterior = ajustesAtrasoMembros[nomeFinal] || {};
const novoAjuste: AjustesMembroMensalidade = {
      mesInicio: ajusteAnterior.mesInicio || mesInicioValido,
      mesesAtrasoExtras: qtdMeses,
    };

    const atualizado: Record<string, AjustesMembroMensalidade> = {
      ...ajustesAtrasoMembros,
      [nomeFinal]: novoAjuste,
    };

    setAjustesAtrasoMembros(atualizado);
    setMembroAtrasoNome('');
    setQtdMesesAtrasoInput('1');
    setMostrarSeletorPagadoresAtraso(false);

    try {
      await AsyncStorage.setItem(
        STORAGE_AJUSTES_ATRASO,
        JSON.stringify(atualizado)
      );
      await sincronizarAjusteMembroNuvem(nomeFinal, novoAjuste);
    } catch {
      Alert.alert(
        'Aviso',
        'Atraso aplicado na sessão, mas falhou ao guardar no dispositivo.'
      );
    }
  }
  async function removerAtrasoMembro(nomeMembro: string) {
    if (!isTesoureiro) return;

    const mesAtual = obterMesAtualIso();
    const novoAjuste: AjustesMembroMensalidade = {
      mesInicio: mesAtual,
      mesesAtrasoExtras: 0,
    };

    const atualizado: Record<string, AjustesMembroMensalidade> = {
      ...ajustesAtrasoMembros,
      [nomeMembro]: novoAjuste,
    };

    setAjustesAtrasoMembros(atualizado);
    if (membroAjusteAberto === nomeMembro) {
      setMembroAjusteAberto(null);
    }

    try {
      await AsyncStorage.setItem(
        STORAGE_AJUSTES_ATRASO,
        JSON.stringify(atualizado)
      );
      await sincronizarAjusteMembroNuvem(nomeMembro, novoAjuste);
    } catch {
      Alert.alert('Aviso', 'Falhou ao guardar a remoção do atraso.');
    }
  }
  async function adicionarOuAtualizarMembro() {
  const nomeLimpo = novoNomeMembro.trim();
  if (!nomeLimpo) {
    Alert.alert('Atenção', 'Digite o nome da pessoa que enviou a mensalidade.');
    return;
  }

  if (indiceEditandoMembro !== null) {
    const anterior = membrosMensalidade[indiceEditandoMembro];
    const duplicado = membrosMensalidade.some(
      (n, idx) =>
        idx !== indiceEditandoMembro &&
        normalizarNome(n) === normalizarNome(nomeLimpo)
    );
    if (duplicado) {
      Alert.alert('Atenção', 'Já existe outro membro com esse nome na lista.');
      return;
    }

    const atualizada = membrosMensalidade.map((nome, idx) =>
      idx === indiceEditandoMembro ? nomeLimpo : nome
    );
    await salvarListaMembros(atualizada);

    if (membroSelecionado === anterior) {
      setMembroSelecionado(nomeLimpo);
    }
    if (descricao.trim() === anterior) {
      setDescricao(nomeLimpo);
    }

    setIndiceEditandoMembro(null);
    setNovoNomeMembro('');
    return;
  }

  // ... restante do código de adicionar novo membro continua aqui embaixo

    const jaExiste = membrosMensalidade.some(
      (n) => n.toLowerCase() === nomeLimpo.toLowerCase()
    );
    if (jaExiste) {
      Alert.alert('Atenção', 'Esse nome já existe na lista.');
      return;
    }
const mesAtual = obterMesAtualIso();
    const ajustesAtualizados: Record<string, AjustesMembroMensalidade> = {
      ...ajustesAtrasoMembros,
      [nomeLimpo]: {
        mesInicio: mesAtual,
        mesesAtrasoExtras: 0,
      },
    };
    setAjustesAtrasoMembros(ajustesAtualizados);
    AsyncStorage.setItem(
      STORAGE_AJUSTES_ATRASO,
      JSON.stringify(ajustesAtualizados)
    ).catch(() => {});

    const novaLista = [...membrosMensalidade, nomeLimpo];
    await salvarListaMembros(novaLista);
    setMembroSelecionado(nomeLimpo);
    setNovoNomeMembro('');
  }
  
  function prepararEdicaoMembro(index: number) {
  setIndiceEditandoMembro(index);
  setNovoNomeMembro(membrosMensalidade[index] || '');
  setTimeout(() => {
    inputMembroRef.current?.focus();
  }, 60);
}

  function cancelarEdicaoMembro() {
    setIndiceEditandoMembro(null);
    setNovoNomeMembro('');
  }

  function excluirMembro(index: number) {
    const alvo = membrosMensalidade[index];
    if (!alvo) return;

    Alert.alert(
      'Remover nome',
      `Deseja remover "${alvo}" do menu de mensalidades?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Remover',
          style: 'destructive',
          onPress: async () => {
            const filtrada = membrosMensalidade.filter((_, idx) => idx !== index);
            await salvarListaMembros(filtrada);
            if (membroSelecionado === alvo) {
              setMembroSelecionado(null);
            }
            if (indiceEditandoMembro === index) {
              cancelarEdicaoMembro();
            }
          },
        },
      ]
    );
  }

 function selecionarMembroMensalidade(nome: string) {
    if (membroSelecionado === nome) {
      setMembroSelecionado(null);
      return;
    }
    setMembroSelecionado(nome);
    if (!descricao.trim()) {
      setDescricao(nome);
    }
    if (!valorTexto.trim()) {
      setValorTexto('130,00');
    }
  }

  async function carregarDadosNuvem() {
    setACarregar(true);
    try {
      const [configRes, lancRes] = await Promise.all([
        supabase
          .from('config_tesouraria')
          .select('receita_inicial')
          .eq('id', 1)
          .single(),
        supabase
          .from('lancamentos')
          .select('*')
          .order('data_iso', { ascending: false })
          .order('criado_em', { ascending: false }),
      ]);

      if (configRes.error) {
        throw configRes.error;
      }
      if (lancRes.error) {
        throw lancRes.error;
      }

      const inicialNum = Number(configRes.data?.receita_inicial ?? 0);
      setReceitaInicial(inicialNum);
      setReceitaInicialTexto(inicialNum.toFixed(2).replace('.', ','));

      const lista = (lancRes.data as LinhaLancamentoDb[]).map(
        mapearLancamentoDb
      );
      setLancamentos(lista);
    } catch {
      Alert.alert(
        'Erro ao ligar ao Supabase',
        'Confere a URL, a chave pública e se as tabelas config_tesouraria e lancamentos foram criadas.'
      );
    } finally {
      setACarregar(false);
    }
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setEmailSessao(data.session?.user?.email ?? null);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setEmailSessao(session?.user?.email ?? null);
      }
    );

    carregarDadosNuvem();
    carregarMembrosEAjustesNuvem();

    const canal = supabase
      .channel('tesouraria_2928_realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lancamentos' },
        () => {
          carregarDadosNuvem();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'config_tesouraria' },
        () => {
          carregarDadosNuvem();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'membros_mensalidade' },
        () => {
          carregarMembrosEAjustesNuvem();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ajustes_atraso_mensalidade' },
        () => {
          carregarMembrosEAjustesNuvem();
        }
      )
      .subscribe();

    return () => {
      authListener.subscription.unsubscribe();
      supabase.removeChannel(canal);
    };
  }, []);

  async function entrarComoTesoureiro() {
    if (!emailLogin.trim() || !senhaLogin) {
      Alert.alert('Atenção', 'Preenche o e-mail e a palavra-passe.');
      return;
    }

    setAAutenticar(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: emailLogin.trim(),
        password: senhaLogin,
      });

      if (error) {
        Alert.alert('Falha no login', error.message);
        return;
      }

      setSenhaLogin('');
      setMostrarLogin(false);
    } finally {
      setAAutenticar(false);
    }
  }

  async function terminarSessao() {
    await supabase.auth.signOut();
    setEditandoReceitaInicial(false);
    setEditandoId(null);
  }

  function limparFormulario() {
    setEditandoId(null);
    setTipo('entrada');
    setCategoria(CATEGORIAS_ENTRADA[0]);
    setDescricao('');
    setValorTexto('');
    setDataTexto(isoParaBr(obterDataHojeIso()));
    setComprovante(null);
    setUrlComprovanteExistente(null);
    setMembroSelecionado(null);
    cancelarEdicaoMembro();
  }

  function selecionarTipo(novoTipo: TipoMovimento) {
    setTipo(novoTipo);
    if (novoTipo === 'entrada') {
      if (
        !CATEGORIAS_ENTRADA.includes(
          categoria as (typeof CATEGORIAS_ENTRADA)[number]
        )
      ) {
        setCategoria(CATEGORIAS_ENTRADA[0]);
      }
    } else {
      setMembroSelecionado(null);
      if (
        !CATEGORIAS_SAIDA.includes(
          categoria as (typeof CATEGORIAS_SAIDA)[number]
        )
      ) {
        setCategoria(CATEGORIAS_SAIDA[0]);
      }
    }
  }

  function selecionarCategoria(novaCategoria: string) {
    setCategoria(novaCategoria);
    if (novaCategoria !== 'MENSALIDADE') {
      setMembroSelecionado(null);
    }
  }

  function iniciarEdicao(item: Lancamento) {
  if (!isTesoureiro) return;
    setEditandoId(item.id);
    setTipo(item.tipo);
    setCategoria(item.categoria);
    setDescricao(item.descricao === item.categoria ? '' : item.descricao);
    setValorTexto(item.valor.toFixed(2).replace('.', ','));
    setDataTexto(item.dataBr);
    setComprovante(item.comprovante ?? null);
    setUrlComprovanteExistente(item.comprovante?.uri ?? null);
    const membroCorrespondente =
      item.categoria === 'MENSALIDADE'
        ? membrosMensalidade.find(
            (m) => m.toLowerCase() === item.descricao.trim().toLowerCase()
          ) ?? null
        : null;
    setMembroSelecionado(membroCorrespondente);
    setItemVisualizando(null);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }

 async function salvarReceitaInicial() {
  if (!isTesoureiro) {
    Alert.alert(
      'Modo de apenas leitura',
      'Inicia sessão como tesoureiro para alterar a receita inicial.'
    );
    return;
  }

    const valor = parseValorPtBr(receitaInicialTexto);
    if (Number.isNaN(valor) || valor < 0) {
      Alert.alert('Atenção', 'Indica um valor inicial válido (ex.: 1500,00).');
      return;
    }

    const { error } = await supabase.from('config_tesouraria').upsert({
      id: 1,
      receita_inicial: valor,
      atualizado_em: new Date().toISOString(),
    });

    if (error) {
      Alert.alert('Erro ao guardar', error.message);
      return;
    }

    setReceitaInicial(valor);
    setEditandoReceitaInicial(false);
  }

  async function tirarFotoComprovante() {
  if (!isTesoureiro) return;
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permissão negada', 'Autoriza o uso da câmara para fotografar.');
      return;
    }

      const res = await ImagePicker.launchCameraAsync({ quality: 0.8 });
      if (!res.canceled && res.assets.length > 0) {
        const asset = res.assets[0];
        setComprovante({
          uri: asset.uri,
          nome: asset.fileName || 'comprovante_camera.jpg',
          isImagem: true,
        });
      }
    }

    async function escolherImagemComprovante() {
  if (!isTesoureiro) return;
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          'Permissão negada',
          'Autoriza o acesso às fotos para anexar o comprovante.'
        );
        return;
      }

      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.8,
      });

      if (!res.canceled && res.assets.length > 0) {
        const asset = res.assets[0];
        setComprovante({
          uri: asset.uri,
          nome: asset.fileName || 'comprovante_imagem.jpg',
          isImagem: true,
        });
      }
    }

    async function escolherArquivoComprovante() {
  if (!isTesoureiro) return;
      const res = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/*'],
        copyToCacheDirectory: true,
      });

      if (!res.canceled && res.assets.length > 0) {
        const arq = res.assets[0];
        setComprovante({
          uri: arq.uri,
          nome: arq.name || 'comprovante_arquivo',
          isImagem: pareceImagem(arq.name || arq.uri, arq.mimeType),
        });
      }
    }

    async function registrarMovimento() {
  if (!isTesoureiro) {
    Alert.alert(
      'Modo de apenas leitura',
      'Inicia sessão como tesoureiro para registar ou editar lançamentos.'
    );
    return;
  }

      const valor = parseValorPtBr(valorTexto);
      const dataIso = brParaIso(dataTexto);

      if (Number.isNaN(valor) || valor <= 0) {
        Alert.alert('Atenção', 'Indica um valor maior que zero (ex.: 100,00).');
        return;
      }

      if (!dataIso) {
        Alert.alert('Atenção', 'Indica a data no formato DD/MM/AAAA.');
        return;
      }
      if (categoria === 'OUTROS' && !descricao.trim()) {
  Alert.alert(
    'Atenção',
    'Indica uma observação ou descrição para lançamentos em OUTROS.'
  );
  return;
}
      const descFinal =
        descricao.trim() ||
        (tipo === 'entrada' && categoria === 'MENSALIDADE' && membroSelecionado
          ? membroSelecionado
          : categoria);
      const dataBr = isoParaBr(dataIso);
      const registroId = editandoId || String(Date.now());

    let urlComprovante: string | null =
  urlComprovanteExistente ?? urlComprovanteExistente ?? null
      if (comprovante) {
        if (comprovante.uri === urlComprovanteExistente) {
          urlComprovante = urlComprovanteExistente;
        } else {
          try {
            urlComprovante = await enviarComprovanteParaBucket(
              comprovante,
              registroId
            );
          } catch (err) {
            const mensagem =
              err instanceof Error  
                ? err.message
                : 'Não foi possível enviar o comprovante para o Storage.';
            Alert.alert('Erro no comprovante', mensagem);
            return;
          }
        }
      }

      const payload = {
        id: registroId,
        descricao: descFinal,
        categoria,
        valor,
        tipo,
        data_br: dataBr,
        data_iso: dataIso,
        comprovante_url: urlComprovante,
        comprovante_nome: comprovante?.nome ?? null,
        comprovante_is_imagem: comprovante?.isImagem ?? false,
      };

      const { error } = editandoId
        ? await supabase.from('lancamentos').update(payload).eq('id', editandoId)
        : await supabase.from('lancamentos').insert(payload);

      if (error) {
        Alert.alert('Erro ao guardar', error.message);
        return;
      }

      const lancamentoSalvo: Lancamento = {
        id: registroId,
        descricao: descFinal,
        categoria,
        valor,
        tipo,
        dataBr,
        dataIso,
      };

      const ehMensalidadeEntrada =
        tipo === 'entrada' && categoria === 'MENSALIDADE';

      limparFormulario();
      await carregarDadosNuvem();

      if (ehMensalidadeEntrada) {
        Alert.alert(
          'Mensalidade registada',
          'Deseja gerar e partilhar o recibo agora?',
          [
            { text: 'Agora não', style: 'cancel' },
            {
              text: 'Partilhar Recibo',
              onPress: () => compartilharReciboMensalidade(lancamentoSalvo),
            },
          ]
        );
      }
    }
    function excluirLancamento(id: string) {
  if (!isTesoureiro) return;
      Alert.alert('Apagar registo', 'Queres apagar este lançamento na nuvem?', [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Apagar',
          style: 'destructive',
          onPress: async () => {
            const { error } = await supabase
              .from('lancamentos')
              .delete()
              .eq('id', id);
            if (error) {
              Alert.alert('Erro ao apagar', error.message);
              return;
            }
            if (editandoId === id) limparFormulario();
            if (itemVisualizando?.id === id) setItemVisualizando(null);
            await carregarDadosNuvem();
          },
        },
      ]);
    }

    function acionarPesquisaHistorico() {
      setFiltroAplicado({
        dia: pesquisaDia.trim().padStart(pesquisaDia.trim() ? 2 : 0, '0'),
        mes: pesquisaMes.trim().padStart(pesquisaMes.trim() ? 2 : 0, '0'),
        ano: pesquisaAno.trim(),
      });
    }

    function limparPesquisaHistorico() {
      setPesquisaDia('');
      setPesquisaMes('');
      setPesquisaAno('');
      setFiltroAplicado({ dia: '', mes: '', ano: '' });
      setFiltroTipo('todos');
    }

    const temFiltroData = Boolean(
      filtroAplicado.dia || filtroAplicado.mes || filtroAplicado.ano
    );

    const lancamentosFiltrados = useMemo(() => {
      return lancamentos.filter((item) => {
        if (filtroTipo !== 'todos' && item.tipo !== filtroTipo) return false;

        const [anoItem, mesItem, diaItem] = item.dataIso.split('-');
        if (filtroAplicado.dia && diaItem !== filtroAplicado.dia) return false;
        if (filtroAplicado.mes && mesItem !== filtroAplicado.mes) return false;
        if (filtroAplicado.ano && anoItem !== filtroAplicado.ano) return false;

        return true;
      });
    }, [lancamentos, filtroTipo, filtroAplicado]);

    const totais = useMemo(() => {
      let entradas = 0;
      let saidas = 0;
      const porCategoria: Record<string, number> = {};

      for (const cat of TODAS_CATEGORIAS) {
        porCategoria[cat] = 0;
      }

      for (const item of lancamentosFiltrados) {
        if (item.tipo === 'entrada') entradas += item.valor;
        else saidas += item.valor;

        porCategoria[item.categoria] =
          (porCategoria[item.categoria] || 0) + item.valor;
      }

      const baseInicial =
        temFiltroData || filtroTipo !== 'todos' ? 0 : receitaInicial;
      const saldo = baseInicial + entradas - saidas;

      return { entradas, saidas, saldo, porCategoria };
    }, [lancamentosFiltrados, receitaInicial, temFiltroData, filtroTipo]);
  const controleMensalidade = useMemo(() => {
      const entradasMensalidade = lancamentos.filter(
        (item) => item.tipo === 'entrada' && item.categoria === 'MENSALIDADE'
      );

      // 1. Situação do mês selecionado em mesRefMensalidade (YYYY-MM)
      const pagamentosNoMes = entradasMensalidade.filter((item) =>
        item.dataIso.startsWith(mesRefMensalidade)
      );

      const pagosNoMes: Array<{
        nome: string;
        valor: number;
        dataBr: string;
      }> = [];
      const naoPagosNoMes: string[] = [];

      for (const membro of membrosMensalidade) {
        const alvo = normalizarNome(membro);
        const pgto = pagamentosNoMes.find((p) =>
        correspondeAoMembro(p.descricao, alvo)
      );

        if (pgto) {
          pagosNoMes.push({
            nome: membro,
            valor: pgto.valor,
            dataBr: pgto.dataBr,
          });
        } else {
          naoPagosNoMes.push(membro);
        }
      }

      // 2. Separação automática de atrasados no último dia de cada mês
      const maisAntigoIso =
  entradasMensalidade.length > 0
    ? entradasMensalidade.reduce<string>(
        (menorData, atual) =>
          atual.dataIso < menorData ? atual.dataIso : menorData,
        entradasMensalidade[0].dataIso
      )
    : undefined;

      const mesesFechados = listarMesesEncerrados(maisAntigoIso);

      const mesAtualPadrao = obterMesAtualIso();

      const atrasados = membrosMensalidade
        .map((membro) => {
          const alvo = normalizarNome(membro);
          const ajuste = ajustesAtrasoMembros[membro];
          const mesInicioMembro = ajuste?.mesInicio?.trim() || mesAtualPadrao;
          const mesesBase = listarMesesEncerrados(mesInicioMembro)

          const mesesEmAtraso = mesesBase.filter((mesAno) => {
  const pagouNesseMes = entradasMensalidade.some(
    (p) => p.dataIso.startsWith(mesAno) && correspondeAoMembro(p.descricao, alvo)
  );
  return !pagouNesseMes;
});

          const extras = Math.max(
            0,
            Math.floor(Number(ajuste?.mesesAtrasoExtras) || 0)
          );
          const quantidadeMeses = mesesEmAtraso.length + extras;
          const valorMensalMembro = valoresMensalidadeMembro[membro] ?? 130;

          return {
            nome: membro,
            mesesEmAtraso,
            mesesAtrasoExtras: extras,
            quantidadeMeses,
            valorDevido: quantidadeMeses * valorMensalMembro,
          };
        })
        .filter((item) => item.quantidadeMeses > 0)
        .sort((a, b) => b.quantidadeMeses - a.quantidadeMeses);

      const totalEmAtrasoGeral = atrasados.reduce(
        (acc, item) => acc + item.valorDevido,
        0
      );

      return {
        pagosNoMes,
        naoPagosNoMes,
        atrasados,
        totalEmAtrasoGeral,
        mesesFechadosCount: mesesFechados.length,
      };
  }, [
      lancamentos,
      membrosMensalidade,
      mesRefMensalidade,
      ajustesAtrasoMembros,
      valoresMensalidadeMembro,
    ]);

function preencherLancamentoMensalidadePendente(
  nomeMembro: string,
  mesAnoIso?: string
) {
  if (!isTesoureiro) {
    Alert.alert(
      'Modo de apenas leitura',
      'Apenas o tesoureiro pode lançar ou quitar mensalidades.'
    );
    return;
  }
  setTipo('entrada');
  setCategoria('MENSALIDADE');
  setMembroSelecionado(nomeMembro);
  setDescricao(nomeMembro);
    const valorMensalidade = valoresMensalidadeMembro?.[nomeMembro] ?? 130;
  setValorTexto(valorMensalidade.toFixed(2).replace('.', ','));
  
  if (mesAnoIso) {
    const [anoHoje, mesHoje, diaHoje] = obterDataHojeIso().split('-');
    setDataTexto(`${diaHoje}/${mesHoje}/${anoHoje}`);
  }

  setMostrarModalAtrasados(false);
  scrollRef.current?.scrollTo({ y: 0, animated: true });
}

async function compartilharListaAtrasados() {
  if (controleMensalidade.atrasados.length === 0) {
    Alert.alert('Tudo em dia', 'Não há membros com mensalidade atrasada.');
    return;
  }

const linhas = controleMensalidade.atrasados.map((item) => {
    const partesMeses: string[] = [];

    if (item.mesesEmAtraso.length > 0) {
      partesMeses.push(item.mesesEmAtraso.map(formatarMesAnoLabel).join(', '));
    }

    if (item.mesesAtrasoExtras > 0) {
      partesMeses.push(`${item.mesesAtrasoExtras} mês(es) extra(s)`);
    }

    const detalheMeses =
      partesMeses.length > 0 ? ` (${partesMeses.join(' + ')})` : '';

    return `• ${item.nome}: ${item.quantidadeMeses} mês(es)${detalheMeses} — Devido: ${formatarMoeda(item.valorDevido)}`;
  });

  const mensagem = [
    'TESOURARIA FILHOS DE ADONIA 2928',
    'RELATÓRIO DE MENSALIDADES EM ATRASO',
    `Valor mensal fixo: ${formatarMoeda(VALOR_MENSALIDADE_PADRAO)}`,
    `Total em aberto: ${formatarMoeda(controleMensalidade.totalEmAtrasoGeral)}`,
    '',
    ...linhas,
  ].join('\n');

  try {
    await Share.share({
      title: 'Mensalidades em Atraso',
      message: mensagem,
    });
  } catch {
    Alert.alert('Erro', 'Não foi possível partilhar a lista de atrasados.');
  }
}

async function compartilharPrestacaoContas() {
  const periodoTexto = [
    filtroAplicado.dia ? `Dia ${filtroAplicado.dia}` : null,
    filtroAplicado.mes ? `Mês ${filtroAplicado.mes}` : null,
    filtroAplicado.ano ? `Ano ${filtroAplicado.ano}` : null,
  ]
    .filter(Boolean)
    .join(' / ');

  const linhasCategorias = TODAS_CATEGORIAS.map(
    (cat) => `• ${cat}: ${formatarMoeda(totais.porCategoria[cat] || 0)}`
  );

  const linhasLancamentos = lancamentosFiltrados.map(
    (item) =>
      `- ${item.dataBr} | ${item.tipo === 'entrada' ? 'ENTRADA' : 'SAÍDA'} | ${item.categoria} | ${item.descricao}: ${item.tipo === 'entrada' ? '+' : '-'}${formatarMoeda(item.valor)}${item.comprovante ? ' [Comprovante]' : ''}`
  );

  const textoRelatorio = [
    'TESOURARIA FILHOS DE ADONIA 2928',
    'PRESTAÇÃO DE CONTAS',
    `Período: ${periodoTexto || 'Todos os registos'}`,
    `Filtro de tipo: ${filtroTipo.toUpperCase()}`,
    '',
    `Receita Inicial: ${formatarMoeda(receitaInicial)}`,
    `Total Entradas: + ${formatarMoeda(totais.entradas)}`,
    `Total Saídas: - ${formatarMoeda(totais.saidas)}`,
    `Saldo: ${formatarMoeda(totais.saldo)}`,
    '',
    'RESUMO POR CATEGORIA:',
    ...linhasCategorias,
    '',
    `LANÇAMENTOS (${lancamentosFiltrados.length}):`,
    ...(linhasLancamentos.length > 0
      ? linhasLancamentos
      : ['Nenhum lançamento no período.']),
  ].join('\n');

  try {
    await Share.share({
      title: 'Prestação de Contas - Tesouraria Filhos de Adonia 2928',
      message: textoRelatorio,
    });
  } catch {
    Alert.alert('Erro', 'Não foi possível partilhar a prestação de contas.');
  }
}

async function compartilharReciboMensalidade(item: Lancamento) {
  const mesReferencia = obterMesPorExtenso(item.dataIso);
  const textoRecibo = montarTextoRecibo({
    nomeIrmao: item.descricao,
    mesReferencia,
    dataPagamento: item.dataBr,
    valor: item.valor,
  });

  try {
    await Share.share({
      title: `Recibo Mensalidade - ${item.descricao}`,
      message: textoRecibo,
    });
  } catch {
    Alert.alert('Erro', 'Não foi possível gerar ou partilhar o recibo.');
  }
}

        const categoriasAtuais =
          tipo === 'entrada' ? CATEGORIAS_ENTRADA : CATEGORIAS_SAIDA;

        return (
          <SafeAreaView style={styles.container}>
            <KeyboardAvoidingView
              style={styles.container}
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
              <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.tituloApp}>Tesouraria Filhos de Adonia 2928</Text>

                <View style={styles.barraAcesso}>
                  <Text style={styles.textoModo}>
                    {isTesoureiro
                      ? `Tesoureiro: ${emailSessao}`
                      : 'Modo: Apenas visualização'}
                  </Text>

                  {emailSessao ? (
                    <TouchableOpacity
                      style={styles.botaoModoSair}
                      onPress={terminarSessao}
                    >
                      <Text style={styles.textoModoBotao}>Sair</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={styles.botaoModoEntrar}
                      onPress={() => setMostrarLogin(!mostrarLogin)}
                    >
                      <Text style={styles.textoModoBotao}>Login Tesoureiro</Text>
                    </TouchableOpacity>
                  )}
                </View>

                {mostrarLogin && !podeEditar && (
                  <View style={styles.card}>
                    <Text style={styles.secaoTitulo}>Acesso do Tesoureiro</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="E-mail"
                      placeholderTextColor="#64748B"
                      autoCapitalize="none"
                      keyboardType="email-address"
                      value={emailLogin}
                      onChangeText={setEmailLogin}
                    />
                    <TextInput
                      style={styles.input}
                      placeholder="Palavra-passe"
                      placeholderTextColor="#64748B"
                      secureTextEntry
                      value={senhaLogin}
                      onChangeText={setSenhaLogin}
                    />
                    <TouchableOpacity
                      style={styles.botaoRegistrar}
                      onPress={entrarComoTesoureiro}
                      disabled={aAutenticar}
                    >
                      <Text style={styles.textoBotaoBranco}>
                        {aAutenticar ? 'A entrar...' : 'Entrar'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                <TouchableOpacity
                  style={styles.botaoRelatorio}
                  onPress={compartilharPrestacaoContas}
                >
                  <Text style={styles.textoBotaoBranco}>
                    Partilhar Prestação de Contas
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.botaoRelatorio,
                    controleMensalidade.atrasados.length > 0 &&
                      styles.abaAtrasadosAtiva,
                  ]}
                  onPress={() => setMostrarModalAtrasados(true)}
                >
                  <Text style={styles.textoBotaoBranco}>
                    Ver Atrasados ({controleMensalidade.atrasados.length})
                  </Text>
                </TouchableOpacity>
                  <TouchableOpacity
                style={styles.botaoTutorialAcesso}
                onPress={abrirTutorialManual}
              >
                <Text style={styles.textoBotaoBranco}>
                  Tutorial e Dúvidas do Tesoureiro
                </Text>
              </TouchableOpacity>
                <View style={styles.card}>
                  <View style={styles.linhaEntre}>
                    <View>
                      <Text style={styles.labelSecundario}>
                        {temFiltroData || filtroTipo !== 'todos'
                          ? 'Saldo do Período Filtrado'
                          : aCarregar
                            ? 'A sincronizar com a nuvem...'
                            : 'Saldo Atual em Caixa'}
                      </Text>
                      <Text style={styles.receitaInicialLabel}>
                        Receita inicial: {formatarMoeda(receitaInicial)}
                      </Text>
                    </View>

                    {isTesoureiro && (
                      <TouchableOpacity
                        style={styles.botaoReceitaInicial}
                        onPress={() => {
                          setReceitaInicialTexto(
                            receitaInicial.toFixed(2).replace('.', ',')
                          );
                          setEditandoReceitaInicial(!editandoReceitaInicial);
                        }}
                      >
                        <Text style={styles.botaoReceitaInicialTexto}>
                          Receita Inicial
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {isTesoureiro && editandoReceitaInicial && (
                    <View style={styles.boxReceitaInicial}>
                      <TextInput
                        style={[styles.input, { flex: 1 }]}
                        placeholder="Ex.: 1500,00"
                        placeholderTextColor="#64748B"
                        keyboardType="decimal-pad"
                        value={receitaInicialTexto}
                        onChangeText={setReceitaInicialTexto}
                      />
                      <TouchableOpacity
                        style={styles.botaoSalvarPequeno}
                        onPress={salvarReceitaInicial}
                      >
                        <Text style={styles.textoBotaoBranco}>Guardar</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  <Text
                    style={[
                      styles.valorSaldo,
                      { color: totais.saldo >= 0 ? '#22C55E' : '#EF4444' },
                    ]}
                  >
                    {formatarMoeda(totais.saldo)}
                  </Text>

                  <View style={styles.linhaTotais}>
                    <View style={styles.boxTotal}>
                      <Text style={styles.labelSecundario}>Entradas</Text>
                      <Text style={styles.textoEntrada}>
                        + {formatarMoeda(totais.entradas)}
                      </Text>
                    </View>
                    <View style={styles.boxTotal}>
                      <Text style={styles.labelSecundario}>Saídas</Text>
                      <Text style={styles.textoSaida}>
                        - {formatarMoeda(totais.saidas)}
                      </Text>
                    </View>
                  </View>
                </View>

                <View style={styles.card}>
                  <Text style={styles.secaoTitulo}>Resumo por Categoria</Text>
                  <View style={styles.gridCategorias}>
  {TODAS_CATEGORIAS.map((cat) => {
    const isNeutro = cat === 'OUTROS';
    const isEntrada =
      !isNeutro &&
      CATEGORIAS_ENTRADA.includes(
        cat as (typeof CATEGORIAS_ENTRADA)[number]
      );
    return (
      <View key={cat} style={styles.boxCategoriaResumo}>
        <Text style={styles.nomeCategoriaResumo}>{cat}</Text>
        <Text
          style={[
            styles.valorCategoriaResumo,
            isNeutro
              ? { color: '#E2E8F0' }
              : isEntrada
                ? styles.textoEntrada
                : styles.textoSaida,
          ]}
        >
          {formatarMoeda(totais.porCategoria[cat] || 0)}
        </Text>
      </View>
    );
  })}
</View>
                </View>

                {isTesoureiro && (
                  <View style={styles.card}>
                    <View style={styles.linhaEntre}>
                      <Text style={styles.secaoTitulo}>
                        {editandoId ? 'A editar lançamento' : 'Novo Lançamento'}
                      </Text>
                      {editandoId && (
                        <TouchableOpacity onPress={limparFormulario}>
                          <Text style={styles.removerTexto}>Cancelar edição</Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    <View style={styles.linhaBotoesTipo}>
                      <TouchableOpacity
                        style={[
                          styles.botaoTipo,
                          tipo === 'entrada' && styles.botaoEntradaAtivo,
                        ]}
                        onPress={() => selecionarTipo('entrada')}
                      >
                        <Text style={styles.textoBotaoBranco}>+ Entrada</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.botaoTipo,
                          tipo === 'saida' && styles.botaoSaidaAtivo,
                        ]}
                        onPress={() => selecionarTipo('saida')}
                      >
                        <Text style={styles.textoBotaoBranco}>- Saída</Text>
                      </TouchableOpacity>
                    </View>

                    <View style={styles.categoriasContainer}>
                      {categoriasAtuais.map((cat) => {
                        const selecionada = categoria === cat;
                        return (
                          <TouchableOpacity
                            key={cat}
                            style={[
                              styles.chipCategoria,
                              selecionada &&
                                (tipo === 'entrada'
                                  ? styles.chipEntradaAtivo
                                  : styles.chipSaidaAtivo),
                            ]}
                            onPress={() => selecionarCategoria(cat)}
                          >
                            <Text
                              style={[
                                styles.chipTexto,
                                selecionada && styles.chipTextoAtivo,
                              ]}
                            >
                              {cat}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                  {categoria === 'MENSALIDADE' && (
                    <View style={styles.boxMembrosMensalidade}>
                      <View style={styles.filtroTipoRow}>
                        <TouchableOpacity
                          style={[
                            styles.filtroTipoBtn,
                            abaMensalidade === 'cadastro' &&
                              styles.filtroTipoBtnAtivo,
                          ]}
                          onPress={() => setAbaMensalidade('cadastro')}
                        >
                          <Text style={styles.filtroTipoTexto}>
                            Pagadores ({membrosMensalidade.length})
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.filtroTipoBtn,
                            abaMensalidade === 'status_mes' &&
                              styles.filtroTipoBtnAtivo,
                          ]}
                          onPress={() => setAbaMensalidade('status_mes')}
                        >
                          <Text style={styles.filtroTipoTexto}>
                            Quem Pagou ({controleMensalidade.pagosNoMes.length}/
                            {membrosMensalidade.length})
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.filtroTipoBtn,
                            abaMensalidade === 'atrasados' &&
                              styles.abaAtrasadosAtiva,
                          ]}
                          onPress={() => setAbaMensalidade('atrasados')}
                        >
                          <Text style={styles.filtroTipoTexto}>
                            Atrasados ({controleMensalidade.atrasados.length})
                          </Text>
                        </TouchableOpacity>
                      </View>

                      {abaMensalidade === 'cadastro' && (
                        <>
                          <Text style={styles.labelAnexo}>
                            Cadastro de Pagadores (Mensalidade Fixa: R$ 130,00)
                          </Text>

                          <View style={styles.linhaReceitaInicial}>
                            <TextInput
                            ref={inputMembroRef} 
                              style={[styles.input, { flex: 1 }]}
                              placeholder={
                                indiceEditandoMembro !== null
                                  ? 'Editar nome selecionado...'
                                  : 'Nome do membro pagador'
                              }
                              placeholderTextColor="#64748B"
                              value={novoNomeMembro}
                              onChangeText={setNovoNomeMembro}
                            />
                            <TouchableOpacity
                              style={styles.botaoSalvarPequeno}
                              onPress={adicionarOuAtualizarMembro}
                            >
                              <Text style={styles.textoBotaoBranco}>
                                {indiceEditandoMembro !== null
                                  ? 'Salvar'
                                  : 'Adicionar'}
                              </Text>
                            </TouchableOpacity>
                            {indiceEditandoMembro !== null && (
                              <TouchableOpacity
                                style={styles.botaoCancelarMembro}
                                onPress={cancelarEdicaoMembro}
                              >
                                <Text style={styles.textoBotaoBranco}>X</Text>
                              </TouchableOpacity>
                            )}
                          </View>

                          {membrosMensalidade.length === 0 ? (
                            <Text style={styles.itemData}>
                              Nenhum nome cadastrado ainda. Adicione acima para criar o
                              banco de pagadores.
                            </Text>
                          ) : (
                            <View style={styles.listaMembrosWrap}>
                              {membrosMensalidade.map((nome, index) => {
                                const ativo = membroSelecionado === nome;
                                return (
                                  <View
                                    key={`${nome}-${index}`}
                                    style={[
                                      styles.itemMembroChip,
                                      ativo && styles.itemMembroChipAtivo,
                                    ]}
                                  >
                                    <TouchableOpacity
                                      onPress={() => selecionarMembroMensalidade(nome)}
                                    >
                                      <Text
                                        style={[
                                          styles.nomeMembroTexto,
                                          ativo && styles.chipTextoAtivo,
                                        ]}
                                      >
                                        {nome}
                                      </Text>
                                    </TouchableOpacity>

                                    <TouchableOpacity
                                      onPress={() => prepararEdicaoMembro(index)}
                                      hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                                    >
                                      <Text style={styles.acaoMembroEditar}>
                                        Editar
                                      </Text>
                                    </TouchableOpacity>

                                    <TouchableOpacity
                                      onPress={() => excluirMembro(index)}
                                    >
                                      <Text style={styles.removerTexto}>Excluir</Text>
                                    </TouchableOpacity>
                                  </View>
                                );
                              })}
                            </View>
                          )}
                        </>
                      )}

                      {abaMensalidade === 'status_mes' && (
                        <View style={{ gap: 8 }}>
                          <View style={styles.linhaEntre}>
                            <Text style={styles.labelAnexo}>
                              Mês de referência: {formatarMesAnoLabel(mesRefMensalidade)}
                            </Text>
                            <TextInput
                              style={[
                                styles.input,
                                { width: 95, paddingVertical: 6, textAlign: 'center' },
                              ]}
                              placeholder="AAAA-MM"
                              placeholderTextColor="#64748B"
                              maxLength={7}
                              value={mesRefMensalidade}
                              onChangeText={setMesRefMensalidade}
                            />
                          </View>

                            {membrosMensalidade.length === 0 ? (
                              <Text style={styles.itemData}>
                                Cadastre os membros na aba &quot;Pagadores&quot; primeiro.
                              </Text>
                            ) : (
                              <>
                                <Text style={styles.textoEntrada}>
                                  Pagos ({controleMensalidade.pagosNoMes.length})
                                </Text>
                                {controleMensalidade.pagosNoMes.length === 0 ? (
                                  <Text style={styles.itemData}>
                                    Nenhum pagamento registado neste mês.
                                  </Text>
                                ) : (
                                  controleMensalidade.pagosNoMes.map((p) => (
                                    <View key={p.nome} style={styles.linhaStatusMembro}>
                                      <Text
                                       style={[styles.nomeMembroTexto, { flex: 1, flexShrink: 1, minWidth: 0, marginRight: 8 }]}
  numberOfLines={2}
>
  {p.nome}
                                    </Text>
                                      <Text style={styles.textoEntrada}>
                                        {formatarMoeda(p.valor)} • {p.dataBr}
                                      </Text>
                                    </View>
                                  ))
                                )}

                                <Text style={styles.textoSaida}>
                                  Não Pagaram ({controleMensalidade.naoPagosNoMes.length})
                                </Text>
                                {controleMensalidade.naoPagosNoMes.length === 0 ? (
                                  <Text style={styles.itemData}>
                                    Todos os membros pagaram este mês!
                                  </Text>
                                ) : (
                                  controleMensalidade.naoPagosNoMes.map((nome) => (
                                    <View key={nome} style={styles.linhaStatusMembro}>
                                      <Text
  style={[styles.nomeMembroTexto, { flex: 1, flexShrink: 1, minWidth: 0, marginRight: 8 }]}
  numberOfLines={2}
>
  {nome}
</Text>
                                      <TouchableOpacity
                                        style={styles.botaoDarBaixa}
                                        onPress={() =>
                                          preencherLancamentoMensalidadePendente(
                                            nome,
                                            mesRefMensalidade
                                          )
                                        }
                                      >
                                        <Text style={styles.textoModoBotao}>
                                          Lançar R$ 130
                                        </Text>
                                      </TouchableOpacity>
                                    </View>
                                  ))
                                )}
                              </>
                            )}
                          </View>
                        )}

                        {abaMensalidade === 'atrasados' && (
      <View style={{ gap: 8, width: '100%', alignSelf: 'stretch' }}>
        <View style={styles.linhaEntre}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.labelAnexo}>
              Inadimplentes (fechamento automático no último dia do mês)
            </Text>
            <Text style={styles.itemData}>
              Total em aberto:{' '}
              {formatarMoeda(controleMensalidade.totalEmAtrasoGeral)} - Valor
              fixo: R$ 130,00/mês
            </Text>
          </View>

          {controleMensalidade.atrasados.length > 0 && (
            <TouchableOpacity
              style={styles.botaoPartilharAtrasados}
              onPress={compartilharListaAtrasados}
            >
              <Text style={styles.textoModoBotao}>Partilhar</Text>
            </TouchableOpacity>
          )}
        </View>

        {isTesoureiro && (
          <View style={styles.boxAdicionarAtrasado}>
            <View style={styles.linhaEntre}>
              <Text style={styles.labelAnexo}>Adicionar Membro em Atraso</Text>
              {membrosMensalidade.length > 0 && (
                <TouchableOpacity
                  onPress={() =>
                    setMostrarSeletorPagadoresAtraso(!mostrarSeletorPagadoresAtraso)
                  }
                >
                  <Text style={styles.acaoMembroEditar}>
                    {mostrarSeletorPagadoresAtraso
                      ? 'Esconder pagadores'
                      : 'Escolher da lista'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {mostrarSeletorPagadoresAtraso && membrosMensalidade.length > 0 && (
              <View style={styles.listaMembrosWrap}>
                {membrosMensalidade.map((nome, idx) => (
                  <TouchableOpacity
                    key={`${nome}-${idx}`}
                    style={styles.itemMembroChip}
                    onPress={() => {
                      setMembroAtrasoNome(nome);
                      setMostrarSeletorPagadoresAtraso(false);
                    }}
                  >
                    <Text style={styles.nomeMembroTexto}>{nome}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <TextInput
              style={styles.input}
              placeholder="Nome completo do membro em atraso"
              placeholderTextColor="#64748B"
              value={membroAtrasoNome}
              onChangeText={setMembroAtrasoNome}
            />

            <View style={styles.linhaCampos}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Meses em atraso (ex.: 2)"
                placeholderTextColor="#64748B"
                keyboardType="number-pad"
                value={qtdMesesAtrasoInput}
                onChangeText={setQtdMesesAtrasoInput}
              />
              <TextInput
                style={[styles.input, { width: 120 }]}
                placeholder="Mês ref. (AAAA-MM)"
                placeholderTextColor="#64748B"
                maxLength={7}
                value={mesInicioAtrasoInput}
                onChangeText={setMesInicioAtrasoInput}
              />
            </View>

            <TouchableOpacity
              style={styles.botaoRegistrar}
              onPress={adicionarMembroAtrasado}
            >
              <Text style={styles.textoBotaoBranco}>
                Adicionar à Lista de Atrasados
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {controleMensalidade.atrasados.length === 0 ? (
          <Text style={styles.itemData}>
            Nenhum membro com mensalidade atrasada até o momento.
          </Text>
        ) : (
          controleMensalidade.atrasados.map((item) => {
            const ajusteMembro = ajustesAtrasoMembros[item.nome];
            const editandoEsteMembro =
              isTesoureiro && membroAjusteAberto === item.nome;

            return (
              <View key={item.nome} style={styles.cardAtrasadoItem}>
                <View style={styles.linhaEntre}>
                  <Text style={styles.nomeMembroTexto}>{item.nome}</Text>
                  <Text style={styles.textoSaida}>
                    {formatarMoeda(item.valorDevido)}
                  </Text>
                </View>

            <Text style={styles.itemData}>
              {item.quantidadeMeses} mês(es) em atraso:
              {item.mesesEmAtraso.length > 0
                ? ` ${item.mesesEmAtraso.map(formatarMesAnoLabel).join(', ')}`
                : ''}
              {item.mesesAtrasoExtras > 0
                ? `${item.mesesEmAtraso.length > 0 ? ' + ' : ' '}${item.mesesAtrasoExtras} extra(s)`
                : ''}
            </Text>

            {ajusteMembro?.mesInicio && (
              <Text style={styles.itemData}>
                Contagem a partir de:{' '}
                {formatarMesAnoLabel(ajusteMembro.mesInicio)}
              </Text>
            )}

            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: 8,
                marginTop: 4,
              }}
            >
              {item.mesesEmAtraso[0] && (
                <TouchableOpacity
                  style={styles.botaoDarBaixa}
                  onPress={() =>
                    preencherLancamentoMensalidadePendente(
                      item.nome,
                      item.mesesEmAtraso[0]
                    )
                  }
                >
                  <Text style={styles.textoModoBotao}>
                    Quitar {formatarMesAnoLabel(item.mesesEmAtraso[0])} (R$
                    130)
                  </Text>
                </TouchableOpacity>
              )}

              {isTesoureiro && (
                <TouchableOpacity
                  style={styles.botaoSalvarPequeno}
                  onPress={() =>
                    editandoEsteMembro
                      ? setMembroAjusteAberto(null)
                      : abrirAjusteMembro(item.nome)
                  }
                >
                  <Text style={styles.textoBotaoBranco}>
                    {editandoEsteMembro ? 'Fechar ajuste' : 'Ajustar'}
                  </Text>
                </TouchableOpacity>
              )}
              {isTesoureiro && (
                <TouchableOpacity
                  style={styles.botaoRemoverAtraso}
                  onPress={() => removerAtrasoMembro(item.nome)}
                >
                  <Text style={styles.removerTexto}>Zerar atraso</Text>
                </TouchableOpacity>
              )}
            </View>

            {editandoEsteMembro && (
              <View style={{ gap: 8, marginTop: 8 }}>
                <View style={styles.linhaCampos}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    placeholder="Mês início (AAAA-MM)"
                    placeholderTextColor="#64748B"
                    maxLength={7}
                    value={mesInicioInput}
                    onChangeText={setMesInicioInput}
                  />
                  <TextInput
                    style={[styles.input, { width: 110 }]}
                    placeholder="Extras (nº)"
                    placeholderTextColor="#64748B"
                    keyboardType="number-pad"
                    value={mesesExtrasInput}
                    onChangeText={setMesesExtrasInput}
                  />
                </View>

                <TouchableOpacity
                  style={styles.botaoSalvarPequeno}
                  onPress={() => salvarAjusteMembro(item.nome)}
                >
                  <Text style={styles.textoBotaoBranco}>Salvar ajuste</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        );
      })
    )}
  </View>
)}
                </View>
              )}

              <TextInput
                style={styles.input}
                placeholder="Observação / Descrição (opcional)"
                placeholderTextColor="#64748B"
                value={descricao}
                onChangeText={setDescricao}
              />

              <View style={styles.linhaCampos}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder="Valor R$ (ex.: 150,00)"
                  placeholderTextColor="#64748B"
                  keyboardType="decimal-pad"
                  value={valorTexto}
                  onChangeText={setValorTexto}
                />
                <TextInput
                  style={[styles.input, { width: 125 }]}
                  placeholder="DD/MM/AAAA"
                  placeholderTextColor="#64748B"
                  value={dataTexto}
                  onChangeText={setDataTexto}
                />
              </View>

              <View style={styles.boxAnexo}>
                <Text style={styles.labelAnexo}>Comprovante</Text>

                <View style={styles.linhaBotoesAnexo}>
                  <TouchableOpacity
                    style={styles.botaoAnexo}
                    onPress={tirarFotoComprovante}
                  >
                    <Text style={styles.textoAnexo}>Câmara</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.botaoAnexo}
                    onPress={escolherImagemComprovante}
                  >
                    <Text style={styles.textoAnexo}>Imagem</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.botaoAnexo}
                    onPress={escolherArquivoComprovante}
                  >
                    <Text style={styles.textoAnexo}>Ficheiro / PDF</Text>
                  </TouchableOpacity>
                </View>

                {comprovante && (
                  <View style={styles.previewAnexo}>
                    {comprovante.isImagem && (
                      <Image
                        source={{ uri: comprovante.uri }}
                        style={styles.miniatura}
                      />
                    )}
                    <Text style={styles.nomeArquivo} numberOfLines={1}>
                      {comprovante.nome}
                    </Text>
                    <TouchableOpacity onPress={() => setComprovante(null)}>
                      <Text style={styles.removerTexto}>Remover</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>

              <TouchableOpacity
                style={styles.botaoRegistrar}
                onPress={registrarMovimento}
              >
                <Text style={styles.textoBotaoBranco}>
                  {editandoId ? 'Guardar Alteração' : 'Registar Lançamento'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.card}>
            <Text style={styles.secaoTitulo}>Pesquisar Histórico</Text>

            <View style={styles.linhaCampos}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Dia (ex.: 01)"
                placeholderTextColor="#64748B"
                keyboardType="number-pad"
                maxLength={2}
                value={pesquisaDia}
                onChangeText={setPesquisaDia}
              />
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Mês (ex.: 12)"
                placeholderTextColor="#64748B"
                keyboardType="number-pad"
                maxLength={2}
                value={pesquisaMes}
                onChangeText={setPesquisaMes}
              />
              <TextInput
                style={[styles.input, { flex: 1.3 }]}
                placeholder="Ano (ex.: 2026)"
                placeholderTextColor="#64748B"
                keyboardType="number-pad"
                maxLength={4}
                value={pesquisaAno}
                onChangeText={setPesquisaAno}
              />
            </View>

            <View style={styles.linhaBotoesTipo}>
              <TouchableOpacity
                style={styles.botaoPesquisar}
                onPress={acionarPesquisaHistorico}
              >
                <Text style={styles.textoBotaoBranco}>Pesquisar Data</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.botaoLimpar}
                onPress={limparPesquisaHistorico}
              >
                <Text style={styles.textoBotaoBranco}>Limpar</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.filtroTipoRow}>
              {(
                [
                  { id: 'todos', nome: 'Todos' },
                  { id: 'entrada', nome: 'Entradas' },
                  { id: 'saida', nome: 'Saídas' },
                ] as const
              ).map((item) => (
                <TouchableOpacity
                  key={item.id}
                  style={[
                    styles.filtroTipoBtn,
                    filtroTipo === item.id && styles.filtroTipoBtnAtivo,
                  ]}
                  onPress={() => setFiltroTipo(item.id)}
                >
                  <Text style={styles.filtroTipoTexto}>{item.nome}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <Text style={styles.secaoTitulo}>
            Histórico ({lancamentosFiltrados.length})
          </Text>

          <FlatList
            data={lancamentosFiltrados}
            keyExtractor={(item) => item.id}
            scrollEnabled={false}
            ListEmptyComponent={
              <Text style={styles.vazioTexto}>
                Nenhum lançamento encontrado.
              </Text>
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={[
                  styles.itemLista,
                  editandoId === item.id && styles.itemEditando,
                ]}
                onPress={() => setItemVisualizando(item)}
                onLongPress={() => excluirLancamento(item.id)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemCategoria}>{item.categoria}</Text>
                  {item.descricao !== item.categoria && (
                    <Text style={styles.itemDescricao}>{item.descricao}</Text>
                  )}
                  <Text style={styles.itemData}>
                    {item.dataBr}
                    {item.comprovante ? ' • Comprovante anexado' : ''} •{' '}
                    {isTesoureiro
                      ? 'Toque p/ ver ou editar • Segure p/ apagar'
                      : 'Toque p/ ver detalhes'}
                  </Text>
                </View>

                <Text
                  style={[
                    styles.itemValor,
                    item.tipo === 'entrada'
                      ? styles.textoEntrada
                      : styles.textoSaida,
                  ]}
                >
                  {item.tipo === 'entrada' ? '+' : '-'}{' '}
                  {formatarMoeda(item.valor)}
                </Text>
              </TouchableOpacity>
            )}
          />
        </ScrollView>

        <Modal
          visible={!!itemVisualizando}
          transparent
          animationType="slide"
          onRequestClose={() => setItemVisualizando(null)}
        >
          <View style={styles.modalFundo}>
            <View style={styles.modalCard}>
              <ScrollView contentContainerStyle={styles.modalConteudoScroll}>
                {itemVisualizando && (
                  <>
                    <Text style={styles.modalTitulo}>
                      {itemVisualizando.categoria}
                    </Text>
                    <Text style={styles.modalSubtitulo}>
                      {itemVisualizando.descricao} • {itemVisualizando.dataBr}
                    </Text>
                    <Text
                      style={[
                        styles.modalValor,
                        itemVisualizando.tipo === 'entrada'
                          ? styles.textoEntrada
                          : styles.textoSaida,
                      ]}
                    >
                      {itemVisualizando.tipo === 'entrada' ? '+' : '-'}{' '}
                      {formatarMoeda(itemVisualizando.valor)}
                    </Text>

                    {itemVisualizando.comprovante ? (
                      <>
                        {itemVisualizando.comprovante.isImagem ? (
                          <Image
                            source={{ uri: itemVisualizando.comprovante.uri }}
                            style={styles.imagemAmpliada}
                            resizeMode="contain"
                          />
                        ) : (
                          <View style={styles.arquivoInfoBox}>
                            <Text style={styles.nomeArquivo}>
                              Ficheiro anexado: {itemVisualizando.comprovante.nome}
                            </Text>
                            <Text style={styles.itemData}>
                              Referência: {itemVisualizando.comprovante.uri}
                            </Text>
                          </View>
                        )}

                        <TouchableOpacity
                          style={styles.botaoAbrirExterno}
                          onPress={() =>
                            abrirComprovanteExterno(
                              itemVisualizando.comprovante?.uri
                            )
                          }
                        >
                          <Text style={styles.textoBotaoBranco}>
                            {itemVisualizando.comprovante.isImagem
                              ? 'Abrir Comprovante Externo'
                              : 'Abrir PDF / Comprovante'}
                          </Text>
                        </TouchableOpacity>
                      </>
                    ) : (
                      <Text style={styles.semComprovante}>
                        Sem comprovante anexado neste lançamento.
                      </Text>
                    )}
                    {itemVisualizando.tipo === 'entrada' &&
  itemVisualizando.categoria === 'MENSALIDADE' && (
    <TouchableOpacity
      style={styles.botaoReciboModal}
      onPress={() => compartilharReciboMensalidade(itemVisualizando)}
    >
      <Text style={styles.textoBotaoBranco}>
        Gerar / Partilhar Recibo
      </Text>
    </TouchableOpacity>
  )}

                    <View style={styles.linhaBotoesTipo}>
                      {isTesoureiro && (
                        <TouchableOpacity
                          style={styles.botaoEditarModal}
                          onPress={() => iniciarEdicao(itemVisualizando)}
                        >
                          <Text style={styles.textoBotaoBranco}>Editar</Text>
                        </TouchableOpacity>
                      )}

                      <TouchableOpacity
                        style={styles.botaoFecharModal}
                        onPress={() => setItemVisualizando(null)}
                      >
                        <Text style={styles.textoBotaoBranco}>Fechar</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
         <Modal
          visible={mostrarModalAtrasados}
          transparent
          animationType="slide"
          onRequestClose={() => setMostrarModalAtrasados(false)}
        >
          <View style={styles.modalFundo}>
            <View style={styles.modalCard}>
              <ScrollView contentContainerStyle={styles.modalConteudoScroll}>
                <View style={styles.linhaEntre}>
                  <Text style={styles.modalTitulo}>
                    Mensalidades em Atraso ({controleMensalidade.atrasados.length})
                  </Text>
                  <TouchableOpacity onPress={() => setMostrarModalAtrasados(false)}>
                    <Text style={styles.removerTexto}>Fechar</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.itemData}>
                  Total em aberto:{' '}
                  {formatarMoeda(controleMensalidade.totalEmAtrasoGeral)} — Valor
                  fixo: R$ 130,00/mês
                </Text>

                {!isTesoureiro && (
                  <Text style={styles.itemData}>
                    Modo visualização: apenas leitura.
                  </Text>
                )}

                {controleMensalidade.atrasados.length > 0 && (
                  <TouchableOpacity
                    style={styles.botaoPartilharAtrasados}
                    onPress={compartilharListaAtrasados}
                  >
                    <Text style={styles.textoModoBotao}>
                      Partilhar Lista de Atrasados
                    </Text>
                  </TouchableOpacity>
                )}

                {isTesoureiro && (
                  <View style={styles.boxAdicionarAtrasado}>
                    <View style={styles.linhaEntre}>
                      <Text style={styles.labelAnexo}>
                        Adicionar Membro em Atraso
                      </Text>
                      {membrosMensalidade.length > 0 && (
                        <TouchableOpacity
                          onPress={() =>
                            setMostrarSeletorPagadoresAtraso(
                              !mostrarSeletorPagadoresAtraso
                            )
                          }
                        >
                          <Text style={styles.acaoMembroEditar}>
                            {mostrarSeletorPagadoresAtraso
                              ? 'Esconder pagadores'
                              : 'Escolher da lista'}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    {mostrarSeletorPagadoresAtraso &&
                      membrosMensalidade.length > 0 && (
                        <View style={styles.listaMembrosWrap}>
                          {membrosMensalidade.map((nome, idx) => (
                            <TouchableOpacity
                              key={`${nome}-${idx}`}
                              style={styles.itemMembroChip}
                              onPress={() => {
                                setMembroAtrasoNome(nome);
                                setMostrarSeletorPagadoresAtraso(false);
                              }}
                            >
                              <Text style={styles.nomeMembroTexto}>{nome}</Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}

                    <TextInput
                      style={styles.input}
                      placeholder="Nome completo do membro em atraso"
                      placeholderTextColor="#64748B"
                      value={membroAtrasoNome}
                      onChangeText={setMembroAtrasoNome}
                    />

                    <View style={styles.linhaCampos}>
                      <TextInput
                        style={[styles.input, { flex: 1 }]}
                        placeholder="Meses em atraso (ex.: 2)"
                        placeholderTextColor="#64748B"
                        keyboardType="number-pad"
                        value={qtdMesesAtrasoInput}
                        onChangeText={setQtdMesesAtrasoInput}
                      />
                      <TextInput
                        style={[styles.input, { width: 120 }]}
                        placeholder="Mês ref. (AAAA-MM)"
                        placeholderTextColor="#64748B"
                        maxLength={7}
                        value={mesInicioAtrasoInput}
                        onChangeText={setMesInicioAtrasoInput}
                      />
                    </View>

                    <TouchableOpacity
                      style={styles.botaoRegistrar}
                      onPress={adicionarMembroAtrasado}
                    >
                      <Text style={styles.textoBotaoBranco}>
                        Adicionar à Lista de Atrasados
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

                {controleMensalidade.atrasados.length === 0 ? (
                  <Text style={styles.itemData}>
                    Nenhum membro com mensalidade atrasada até o momento.
                  </Text>
                ) : (
                  controleMensalidade.atrasados.map((item) => {
                    const ajusteMembro = ajustesAtrasoMembros[item.nome];
                    const editandoEsteMembro =
                      isTesoureiro && membroAjusteAberto === item.nome;
                    const valorMensalAtual =
                      valoresMensalidadeMembro[item.nome] ?? 130;
                    const temValorPersonalizado =
                      valoresMensalidadeMembro[item.nome] !== undefined;
                    const editandoValorEsteMembro =
                      isTesoureiro && membroValorAberto === item.nome;
                    return (
                      <View key={item.nome} style={styles.cardAtrasadoItem}>
                        <View style={styles.linhaEntre}>
                          <Text style={styles.nomeMembroTexto}>{item.nome}</Text>
                          <Text style={styles.textoSaida}>
                            {formatarMoeda(item.valorDevido)}
                          </Text>
                        </View>

                        <Text style={styles.itemData}>
                          {item.quantidadeMeses} mês(es) em atraso:
                          {item.mesesEmAtraso.length > 0
                            ? ` ${item.mesesEmAtraso
                                .map(formatarMesAnoLabel)
                                .join(', ')}`
                            : ''}
                          {item.mesesAtrasoExtras > 0
                            ? `${item.mesesEmAtraso.length > 0 ? ' + ' : ' '}${item.mesesAtrasoExtras} extra(s)`
                            : ''}
                        </Text>

                        {ajusteMembro?.mesInicio && (
                          <Text style={styles.itemData}>
                            Contagem a partir de:{' '}
                            {formatarMesAnoLabel(ajusteMembro.mesInicio)}
                          </Text>
                        )}
                        <Text style={styles.itemData}>
                          Valor mensal: {formatarMoeda(valorMensalAtual)}
                          {temValorPersonalizado ? ' (personalizado)' : ' (padrão)'}
                        </Text>
                        {isTesoureiro && (
                          <View
                            style={{
                              flexDirection: 'row',
                              flexWrap: 'wrap',
                              gap: 8,
                              marginTop: 4,
                            }}
                          >
                            {item.mesesEmAtraso[0] && (
                              <TouchableOpacity 
                                style={styles.botaoDarBaixa}
                                onPress={() =>
                                  preencherLancamentoMensalidadePendente(
                                    item.nome,
                                    item.mesesEmAtraso[0]
                                  )
                                }
                              >
                                <Text style={styles.textoModoBotao}>
                                  Quitar{' '}
                                  {formatarMesAnoLabel(item.mesesEmAtraso[0])}{' '}
                                  (R$ 130)
                                </Text>
                              </TouchableOpacity>
                            )}

                            <TouchableOpacity
                              style={styles.botaoSalvarPequeno}
                              onPress={() =>
                                editandoEsteMembro
                                  ? setMembroAjusteAberto(null)
                                  : abrirAjusteMembro(item.nome)
                              }
                            >
                              <Text style={styles.textoBotaoBranco}>
                                {editandoEsteMembro
                                  ? 'Fechar ajuste'
                                  : 'Ajustar'}
                              </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={styles.botaoSecundarioPequeno}
                              onPress={() => {
                                if (editandoValorEsteMembro) {
                                  setMembroValorAberto(null);
                                } else {
                                  setMembroAjusteAberto(null);
                                  setMembroValorAberto(item.nome);
                                  setValorMensalInput(String(valorMensalAtual));
                                }
                              }}
                            >
                              <Text style={styles.textoBotaoBranco}>
                                {editandoValorEsteMembro
                                  ? 'Fechar valor'
                                  : 'Editar valor'}
                              </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={styles.botaoRemoverAtraso}
                              onPress={() => removerAtrasoMembro(item.nome)}
                            >
                              <Text style={styles.removerTexto}>
                                Zerar atraso
                              </Text>
                            </TouchableOpacity>
                          </View>
                        )}
                        {editandoValorEsteMembro && (
                          <View style={{ marginTop: 8, gap: 6 }}>
                            <TextInput
                              style={styles.input}
                              placeholder="Ex.: 130 ou 150,00"
                              placeholderTextColor="#64748B"
                              keyboardType="decimal-pad"
                              value={valorMensalInput}
                              onChangeText={setValorMensalInput}
                            />
                            <View style={{ flexDirection: 'row', gap: 8 }}>
                              <TouchableOpacity
                                style={styles.botaoSalvarPequeno}
                                onPress={async () => {
                                  const normalizado = Number(
                                    valorMensalInput
                                      .replace(/\s+/g, '')
                                      .replace(',', '.')
                                  );
                                  if (!Number.isFinite(normalizado) || normalizado <= 0) {
                                    Alert.alert(
                                      'Valor inválido',
                                      'Digite um valor mensal maior que zero.'
                                    );
                                    return;
                                  }
                                  await definirValorMensalidadeMembro(
                                    item.nome,
                                    normalizado
                                  );
                                  setMembroValorAberto(null);
                                }}
                              >
                                <Text style={styles.textoBotaoBranco}>
                                  Salvar valor
                                </Text>
                              </TouchableOpacity>

                              {temValorPersonalizado && (
                                <TouchableOpacity
                                  style={styles.botaoSecundarioPequeno}
                                  onPress={async () => {
                                    await definirValorMensalidadeMembro(
                                      item.nome,
                                      null
                                    );
                                    setMembroValorAberto(null);
                                  }}
                                >
                                  <Text style={styles.textoBotaoBranco}>
                                    Repor R$ 130
                                  </Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          </View>
                        )}
                        
                        {editandoEsteMembro && (
                          <View style={{ gap: 8, marginTop: 8 }}>
                            <View style={styles.linhaCampos}>
                              <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="Mês início (AAAA-MM)"
                                placeholderTextColor="#64748B"
                                maxLength={7}
                                value={mesInicioInput}
                                onChangeText={setMesInicioInput}
                              />
                              <TextInput
                                style={[styles.input, { width: 110 }]}
                                placeholder="Extras (nº)"
                                placeholderTextColor="#64748B"
                                keyboardType="number-pad"
                                value={mesesExtrasInput}
                                onChangeText={setMesesExtrasInput}
                              />
                            </View>

                            <TouchableOpacity
                              style={styles.botaoSalvarPequeno}
                              onPress={() => salvarAjusteMembro(item.nome)}
                            >
                              <Text style={styles.textoBotaoBranco}>
                                Salvar ajuste
                              </Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    );
                  })
                )}

                <TouchableOpacity
                  style={styles.botaoFecharModal}
                  onPress={() => setMostrarModalAtrasados(false)}
                >
                  <Text style={styles.textoBotaoBranco}>Fechar</Text>
                </TouchableOpacity>
              </ScrollView>
            </View>
          </View>
        </Modal> 
        <Modal
          visible={mostrarModalTutorial}
          transparent
          animationType="fade"
          onRequestClose={concluirOuFecharTutorial}
        >
          <View style={styles.modalFundo}>
            <View style={styles.modalCard}>
              <ScrollView contentContainerStyle={styles.modalConteudoScroll}>
                <View style={styles.linhaEntre}>
                  <Text style={styles.modalTitulo}>Tutorial do App</Text>
                  <TouchableOpacity onPress={concluirOuFecharTutorial}>
                    <Text style={styles.removerTexto}>Fechar</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.itemData}>
                  Passo {passoTutorialAtual + 1} de{' '}
                  {PASSOS_TUTORIAL_TESOUREIRO.length}
                </Text>

                <View style={styles.cardTutorialPasso}>
                  <Text style={styles.secaoTitulo}>
                    {PASSOS_TUTORIAL_TESOUREIRO[passoTutorialAtual].titulo}
                  </Text>
                  <Text style={styles.textoTutorialPasso}>
                    {PASSOS_TUTORIAL_TESOUREIRO[passoTutorialAtual].texto}
                  </Text>
                </View>

                <View style={styles.linhaBotoesTipo}>
                  {passoTutorialAtual > 0 && (
                    <TouchableOpacity
                      style={styles.botaoLimpar}
                      onPress={() =>
                        setPassoTutorialAtual((prev) => Math.max(0, prev - 1))
                      }
                    >
                      <Text style={styles.textoBotaoBranco}>Anterior</Text>
                    </TouchableOpacity>
                  )}

                  {passoTutorialAtual <
                  PASSOS_TUTORIAL_TESOUREIRO.length - 1 ? (
                    <TouchableOpacity
                      style={styles.botaoRegistrar}
                      onPress={() =>
                        setPassoTutorialAtual((prev) =>
                          Math.min(
                            PASSOS_TUTORIAL_TESOUREIRO.length - 1,
                            prev + 1
                          )
                        )
                      }
                    >
                      <Text style={styles.textoBotaoBranco}>Próximo</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={styles.botaoSalvarPequeno}
                      onPress={concluirOuFecharTutorial}
                    >
                      <Text style={styles.textoBotaoBranco}>Concluir</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </ScrollView>
            </View>
          </View>
        </Modal>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  boxAjusteMembro: {
    backgroundColor: '#0F172A',
    borderRadius: 8,
    padding: 8,
    gap: 6,
    borderWidth: 1,
    borderColor: '#334155',
  },
  boxAdicionarAtrasado: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    padding: 10,
    gap: 8,
  },
  botaoSecundarioPequeno: {
    backgroundColor: '#334155',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 6,
    alignItems: 'center',
  },
  botaoRemoverAtraso: {
    backgroundColor: '#450A0A',
    borderWidth: 1,
    borderColor: '#991B1B',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 6,
  },
  botaoReciboModal: {
    backgroundColor: '#0F766E',
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
    gap: 12,
  },
  tituloApp: {
    fontSize: 20,
    fontWeight: '800',
    color: '#F8FAFC',
    textAlign: 'center',
  },
  barraAcesso: {
    backgroundColor: '#1E293B',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  textoModo: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  botaoModoEntrar: {
    backgroundColor: '#0284C7',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  botaoModoSair: {
    backgroundColor: '#334155',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  textoModoBotao: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  botaoRelatorio: {
    backgroundColor: '#0F766E',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  card: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  secaoTitulo: {
    fontSize: 16,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  linhaEntre: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  labelSecundario: {
    fontSize: 12,
    color: '#94A3B8',
  },
  receitaInicialLabel: {
    fontSize: 13,
    color: '#CBD5E1',
    marginTop: 2,
  },
  botaoReceitaInicial: {
    backgroundColor: '#0284C7',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  botaoReceitaInicialTexto: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
  },
  boxReceitaInicial: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  linhaReceitaInicial: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  botaoSalvarPequeno: {
    backgroundColor: '#16A34A',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 8,
  },
  botaoCancelarMembro: {
    backgroundColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 8,
  },
  boxMembrosMensalidade: {
    backgroundColor: '#0F172A',
    borderRadius: 8,
    padding: 10,
    gap: 8,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  listaMembrosWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  itemMembroChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  itemMembroChipAtivo: {
    backgroundColor: '#15803D',
    borderColor: '#22C55E',
  },
  nomeMembroTexto: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '700',
  },
  acaoMembroEditar: {
    color: '#38BDF8',
    fontSize: 11,
    fontWeight: '700',
  },
  valorSaldo: {
    fontSize: 28,
    fontWeight: '800',
  },
  linhaTotais: {
    flexDirection: 'row',
    gap: 10,
  },
  boxTotal: {
    flex: 1,
    backgroundColor: '#0F172A',
    padding: 10,
    borderRadius: 8,
  },
  gridCategorias: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  boxCategoriaResumo: {
    width: '48.5%',
    backgroundColor: '#0F172A',
    borderRadius: 8,
    padding: 10,
    gap: 3,
  },
  nomeCategoriaResumo: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
  },
  valorCategoriaResumo: {
    fontSize: 14,
    fontWeight: '800',
  },
  textoEntrada: {
    color: '#22C55E',
    fontWeight: '700',
    fontSize: 15,
  },
  textoSaida: {
    color: '#EF4444',
    fontWeight: '700',
    fontSize: 15,
  },
  linhaBotoesTipo: {
    flexDirection: 'row',
    gap: 10,
  },
  botaoTipo: {
    flex: 1,
    backgroundColor: '#0F172A',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  botaoEntradaAtivo: {
    backgroundColor: '#15803D',
  },
  botaoSaidaAtivo: {
    backgroundColor: '#B91C1C',
  },
  categoriasContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chipCategoria: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
  },
  chipEntradaAtivo: {
    backgroundColor: '#16A34A',
    borderColor: '#16A34A',
  },
  chipSaidaAtivo: {
    backgroundColor: '#DC2626',
    borderColor: '#DC2626',
  },
  chipTexto: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '700',
  },
  chipTextoAtivo: {
    color: '#FFFFFF',
  },
  input: {
    backgroundColor: '#0F172A',
    color: '#F8FAFC',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  linhaCampos: {
    flexDirection: 'row',
    gap: 8,
  },
  boxAnexo: {
    backgroundColor: '#0F172A',
    borderRadius: 8,
    padding: 10,
    gap: 8,
  },
  labelAnexo: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '700',
  },
  linhaBotoesAnexo: {
    flexDirection: 'row',
    gap: 8,
  },
  botaoAnexo: {
    flex: 1,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    paddingVertical: 8,
    borderRadius: 6,
    alignItems: 'center',
  },
  textoAnexo: {
    color: '#38BDF8',
    fontSize: 12,
    fontWeight: '700',
  },
  previewAnexo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'space-between',
  },
  miniatura: {
    width: 44,
    height: 44,
    borderRadius: 6,
  },
  nomeArquivo: {
    flex: 1,
    color: '#E2E8F0',
    fontSize: 12,
  },
  removerTexto: {
    color: '#F87171',
    fontSize: 12,
    fontWeight: '700',
  },
  botaoRegistrar: {
    backgroundColor: '#2563EB',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  botaoPesquisar: {
    flex: 2,
    backgroundColor: '#0284C7',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  botaoLimpar: {
    flex: 1,
    backgroundColor: '#334155',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  textoBotaoBranco: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  filtroTipoRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filtroTipoBtn: {
    flex: 1,
    backgroundColor: '#0F172A',
    paddingVertical: 7,
    borderRadius: 6,
    alignItems: 'center',
  },
  filtroTipoBtnAtivo: {
    backgroundColor: '#334155',
  },
  filtroTipoTexto: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '600',
  },
  itemLista: {
    backgroundColor: '#1E293B',
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  itemEditando: {
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  itemCategoria: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 14,
  },
  itemDescricao: {
    color: '#CBD5E1',
    fontSize: 13,
    marginTop: 2,
  },
  itemData: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 3,
  },
  itemValor: {
    fontWeight: '800',
    fontSize: 15,
  },
  vazioTexto: {
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 12,
  },
  modalFundo: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 16,
    maxHeight: '85%',
  },
  modalConteudoScroll: {
    gap: 10,
  },
  modalTitulo: {
    color: '#F8FAFC',
    fontSize: 18,
    fontWeight: '800',
  },
  modalSubtitulo: {
    color: '#CBD5E1',
    fontSize: 13,
  },
  modalValor: {
    fontSize: 20,
    fontWeight: '800',
  },
  imagemAmpliada: {
    width: '100%',
    height: 260,
    borderRadius: 8,
    backgroundColor: '#0F172A',
  },
  arquivoInfoBox: {
    backgroundColor: '#0F172A',
    padding: 12,
    borderRadius: 8,
    gap: 4,
  },
  botaoAbrirExterno: {
    backgroundColor: '#0284C7',
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
  },
  semComprovante: {
    color: '#94A3B8',
    fontSize: 13,
    paddingVertical: 12,
  },
  botaoEditarModal: {
    flex: 1,
    backgroundColor: '#2563EB',
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
  },
  
  botaoFecharModal: {
    flex: 1,
    backgroundColor: '#334155',
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
  },
  
  abaAtrasadosAtiva: {
    backgroundColor: '#991B1B',
  },
  linhaStatusMembro: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#1E293B',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    gap: 8,
    width: '100%',
    overflow: 'hidden',
  },
  botaoDarBaixa: {
    backgroundColor: '#0284C7',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  botaoPartilharAtrasados: {
    backgroundColor: '#0F766E',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 6,
  },
  cardAtrasadoItem: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    borderRadius: 8,
    padding: 10,
    gap: 4,
  },
  botaoTutorialAcesso: {
    backgroundColor: '#1D4ED8',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  cardTutorialPasso: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    padding: 14,
    gap: 8,
  },
  textoTutorialPasso: {
    color: '#E2E8F0',
    fontSize: 14,
    lineHeight: 21,
  },
});