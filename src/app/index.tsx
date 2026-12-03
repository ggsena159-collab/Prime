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
const STORAGE_KEY_MEMBROS = '@tesouraria_2928_membros_mensalidade';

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

const CATEGORIAS_ENTRADA = ['MENSALIDADE', 'TRONCO', 'DOAÇÃO'] as const;
const CATEGORIAS_SAIDA = ['ÁGUA', 'ENERGIA', 'MANUTENÇÃO', 'OUTROS'] as const;
const TODAS_CATEGORIAS = [...CATEGORIAS_ENTRADA, ...CATEGORIAS_SAIDA] as const;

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
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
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

  const [emailSessao, setEmailSessao] = useState<string | null>(null);
  const [mostrarLogin, setMostrarLogin] = useState(false);
  const [emailLogin, setEmailLogin] = useState('ggsena.159@gmail.com');
  const [senhaLogin, setSenhaLogin] = useState('');
  const [aAutenticar, setAAutenticar] = useState(false);

  const podeEditar = Boolean(emailSessao);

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

  // Estados para o menu editável de membros na categoria MENSALIDADE
  const [membrosMensalidade, setMembrosMensalidade] = useState<string[]>([]);
  const [membroSelecionado, setMembroSelecionado] = useState<string | null>(null);
  const [novoNomeMembro, setNovoNomeMembro] = useState('');
  const [indiceEditandoMembro, setIndiceEditandoMembro] = useState<number | null>(
    null
  );

  const [itemVisualizando, setItemVisualizando] = useState<Lancamento | null>(
    null
  );

  const [filtroTipo, setFiltroTipo] = useState<FiltroTipo>('todos');
  const [pesquisaDia, setPesquisaDia] = useState('');
  const [pesquisaMes, setPesquisaMes] = useState('');
  const [pesquisaAno, setPesquisaAno] = useState('');
  const [filtroAplicado, setFiltroAplicado] = useState({
    dia: '',
    mes: '',
    ano: '',
  });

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

  async function salvarListaMembros(novaLista: string[]) {
    setMembrosMensalidade(novaLista);
    try {
      await AsyncStorage.setItem(STORAGE_KEY_MEMBROS, JSON.stringify(novaLista));
    } catch {
      Alert.alert('Aviso', 'Não foi possível salvar a lista de nomes no dispositivo.');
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
      const atualizada = membrosMensalidade.map((nome, idx) =>
        idx === indiceEditandoMembro ? nomeLimpo : nome
      );
      await salvarListaMembros(atualizada);
      if (membroSelecionado === anterior) {
        setMembroSelecionado(nomeLimpo);
      }
      setIndiceEditandoMembro(null);
      setNovoNomeMembro('');
      return;
    }

    const jaExiste = membrosMensalidade.some(
      (n) => n.toLowerCase() === nomeLimpo.toLowerCase()
    );
    if (jaExiste) {
      Alert.alert('Atenção', 'Esse nome já existe na lista.');
      return;
    }

    const novaLista = [...membrosMensalidade, nomeLimpo];
    await salvarListaMembros(novaLista);
    setMembroSelecionado(nomeLimpo);
    setNovoNomeMembro('');
  }

  function prepararEdicaoMembro(index: number) {
    setIndiceEditandoMembro(index);
    setNovoNomeMembro(membrosMensalidade[index] || '');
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
    if (!podeEditar) return;
    setEditandoId(item.id);
    setTipo(item.tipo);
    setCategoria(item.categoria);
    setDescricao(item.descricao === item.categoria ? '' : item.descricao);
    setValorTexto(item.valor.toFixed(2).replace('.', ','));
    setDataTexto(item.dataBr);
    setComprovante(item.comprovante ?? null);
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
    if (!podeEditar) {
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
    if (!podeEditar) return;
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
    if (!podeEditar) return;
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
    if (!podeEditar) return;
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
    if (!podeEditar) {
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

    const descFinal =
      descricao.trim() ||
      (tipo === 'entrada' && categoria === 'MENSALIDADE' && membroSelecionado
        ? membroSelecionado
        : categoria);
    const dataBr = isoParaBr(dataIso);
    const registroId = editandoId || String(Date.now());

    let urlComprovante: string | null = null;
    if (comprovante) {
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
    if (!podeEditar) return;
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
      'TESOURARIA FILHO DE ADONIA 2928',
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
        title: 'Prestação de Contas - Tesouraria Filho de Adonia 2928',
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
        <ScrollView ref={scrollRef} contentContainerStyle={styles.scrollContent}>
          <Text style={styles.tituloApp}>Tesouraria Filho de Adonia 2928</Text>

          <View style={styles.barraAcesso}>
            <Text style={styles.textoModo}>
              {podeEditar
                ? `Tesoureiro: ${emailSessao}`
                : 'Modo: Apenas visualização'}
            </Text>

            {podeEditar ? (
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

              {podeEditar && (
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

            {podeEditar && editandoReceitaInicial && (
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
                const isEntrada = CATEGORIAS_ENTRADA.includes(
                  cat as (typeof CATEGORIAS_ENTRADA)[number]
                );
                return (
                  <View key={cat} style={styles.boxCategoriaResumo}>
                    <Text style={styles.nomeCategoriaResumo}>{cat}</Text>
                    <Text
                      style={[
                        styles.valorCategoriaResumo,
                        isEntrada ? styles.textoEntrada : styles.textoSaida,
                      ]}
                    >
                      {formatarMoeda(totais.porCategoria[cat] || 0)}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>

          {podeEditar && (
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
                  <Text style={styles.labelAnexo}>
                    Nomes da Mensalidade (Menu Editável)
                  </Text>

                  <View style={styles.linhaReceitaInicial}>
                    <TextInput
                      style={[styles.input, { flex: 1 }]}
                      placeholder={
                        indiceEditandoMembro !== null
                          ? 'Editar nome selecionado...'
                          : 'Nome de quem mandou a mensalidade'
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
                        {indiceEditandoMembro !== null ? 'Salvar' : 'Adicionar'}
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
                      Nenhum nome cadastrado ainda. Adicione acima para criar o menu.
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
                            >
                              <Text style={styles.acaoMembroEditar}>Editar</Text>
                            </TouchableOpacity>

                            <TouchableOpacity onPress={() => excluirMembro(index)}>
                              <Text style={styles.removerTexto}>Excluir</Text>
                            </TouchableOpacity>
                          </View>
                        );
                      })}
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
                    {podeEditar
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
                      {podeEditar && (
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
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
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
});