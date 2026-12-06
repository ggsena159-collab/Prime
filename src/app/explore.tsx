import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

const SUPABASE_URL = 'https://zpikjyuaurxfncgygurc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_FBOEtzeALnQ8BC74meBPmA_X1oVR5ys';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

type TipoMovimento = 'entrada' | 'saida';

interface LinhaLancamentoDb {
  id: string;
  descricao: string;
  categoria: string;
  valor: number | string;
  tipo: TipoMovimento;
  data_br: string;
  data_iso: string;
  comprovante_url: string | null;
}

interface ResumoMensal {
  chaveMes: string; // Ex.: 2026-12
  rotuloMes: string; // Ex.: 12/2026
  entradas: number;
  saidas: number;
  saldoLiquido: number;
  quantidade: number;
  comComprovante: number;
  porCategoria: Record<string, number>;
}

function formatarMoeda(valor: number): string {
  return valor.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function formatarRotuloMes(chaveMes: string): string {
  const [ano, mes] = chaveMes.split('-');
  if (!ano || !mes) return chaveMes;
  return `${mes}/${ano}`;
}

export default function ExploreScreen() {
  const [carregando, setCarregando] = useState(true);
  const [lancamentos, setLancamentos] = useState<LinhaLancamentoDb[]>([]);
  const [receitaInicial, setReceitaInicial] = useState(0);
  const [mesSelecionado, setMesSelecionado] = useState<string | null>(null);

  async function carregarResumo() {
    setCarregando(true);
    try {
      const [configRes, lancRes] = await Promise.all([
        supabase
          .from('config_tesouraria')
          .select('receita_inicial')
          .eq('id', 1)
          .single(),
        supabase
          .from('lancamentos')
          .select('id, descricao, categoria, valor, tipo, data_br, data_iso, comprovante_url')
          .order('data_iso', { ascending: false }),
      ]);

      if (configRes.error) throw configRes.error;
      if (lancRes.error) throw lancRes.error;

      setReceitaInicial(Number(configRes.data?.receita_inicial ?? 0));
      setLancamentos((lancRes.data as LinhaLancamentoDb[]) ?? []);
    } catch {
      Alert.alert('Erro', 'Não foi possível carregar o resumo mensal.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    carregarResumo();
  }, []);

  const resumosMensais = useMemo<ResumoMensal[]>(() => {
    const mapa = new Map<string, ResumoMensal>();

    for (const item of lancamentos) {
      const chaveMes = item.data_iso ? item.data_iso.slice(0, 7) : '0000-00';
      const valorNum = Number(item.valor) || 0;

      if (!mapa.has(chaveMes)) {
        mapa.set(chaveMes, {
          chaveMes,
          rotuloMes: formatarRotuloMes(chaveMes),
          entradas: 0,
          saidas: 0,
          saldoLiquido: 0,
          quantidade: 0,
          comComprovante: 0,
          porCategoria: {},
        });
      }

      const atual = mapa.get(chaveMes)!;
      if (item.tipo === 'entrada') atual.entradas += valorNum;
      else atual.saidas += valorNum;

      atual.saldoLiquido = atual.entradas - atual.saidas;
      atual.quantidade += 1;
      if (item.comprovante_url) atual.comComprovante += 1;
      atual.porCategoria[item.categoria] =
        (atual.porCategoria[item.categoria] || 0) + valorNum;
    }

    return Array.from(mapa.values()).sort((a, b) =>
      b.chaveMes.localeCompare(a.chaveMes)
    );
  }, [lancamentos]);

  const resumoAtivo = useMemo(() => {
    if (resumosMensais.length === 0) return null;
    if (!mesSelecionado) return resumosMensais[0];
    return (
      resumosMensais.find((m) => m.chaveMes === mesSelecionado) ??
      resumosMensais[0]
    );
  }, [resumosMensais, mesSelecionado]);

  async function exportarResumoMensal() {
    if (!resumoAtivo) {
      Alert.alert('Sem dados', 'Não há lançamentos mensais para exportar.');
      return;
    }

    const linhasCategorias = Object.entries(resumoAtivo.porCategoria).map(
      ([cat, val]) => `• ${cat}: ${formatarMoeda(val)}`
    );

    const itensDoMes = lancamentos.filter((l) =>
      l.data_iso?.startsWith(resumoAtivo.chaveMes)
    );

    const linhasItens = itensDoMes.map(
      (i) =>
        `- ${i.data_br} | ${i.tipo === 'entrada' ? 'ENTRADA' : 'SAÍDA'} | ${i.categoria} | ${i.descricao}: ${i.tipo === 'entrada' ? '+' : '-'}${formatarMoeda(Number(i.valor) || 0)}${i.comprovante_url ? ' [Comprovante]' : ''}`
    );

    const texto = [
      'TESOURARIA FILHO DE ADONIA 2928',
      `RESUMO MENSAL DETALHADO (${resumoAtivo.rotuloMes})`,
      `Receita Inicial Geral (referência): ${formatarMoeda(receitaInicial)}`,
      '',
      `Entradas do Mês: + ${formatarMoeda(resumoAtivo.entradas)}`,
      `Saídas do Mês: - ${formatarMoeda(resumoAtivo.saidas)}`,
      `Resultado Líquido do Mês: ${formatarMoeda(resumoAtivo.saldoLiquido)}`,
      `Lançamentos: ${resumoAtivo.quantidade} (${resumoAtivo.comComprovante} com comprovante)`,
      '',
      'POR CATEGORIA:',
      ...linhasCategorias,
      '',
      'LANÇAMENTOS DO MÊS:',
      ...linhasItens,
    ].join('\n');

    try {
      await Share.share({
        title: `Resumo Mensal ${resumoAtivo.rotuloMes} - Tesouraria 2928`,
        message: texto,
      });
    } catch {
      Alert.alert('Erro', 'Não foi possível exportar o resumo mensal.');
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.topoLinha}>
          <View>
            <Text style={styles.titulo}>Resumo Mensal</Text>
            <Text style={styles.subtitulo}>Tesouraria Filhos de Adonia 2928</Text>
          </View>
          <TouchableOpacity style={styles.botaoAtualizar} onPress={carregarResumo}>
            <Text style={styles.botaoTextoPequeno}>Atualizar</Text>
          </TouchableOpacity>
        </View>

        {carregando ? (
          <View style={styles.cardCentro}>
            <ActivityIndicator color="#38BDF8" />
            <Text style={styles.textoSecundario}>A carregar meses...</Text>
          </View>
        ) : resumosMensais.length === 0 ? (
          <View style={styles.cardCentro}>
            <Text style={styles.textoSecundario}>
              Nenhum lançamento encontrado na nuvem.
            </Text>
          </View>
        ) : (
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.listaMeses}
            >
              {resumosMensais.map((mes) => {
                const selecionado = resumoAtivo?.chaveMes === mes.chaveMes;
                return (
                  <TouchableOpacity
                    key={mes.chaveMes}
                    style={[
                      styles.chipMes,
                      selecionado && styles.chipMesAtivo,
                    ]}
                    onPress={() => setMesSelecionado(mes.chaveMes)}
                  >
                    <Text
                      style={[
                        styles.chipMesTexto,
                        selecionado && styles.chipMesTextoAtivo,
                      ]}
                    >
                      {mes.rotuloMes}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {resumoAtivo && (
              <View style={styles.card}>
                <Text style={styles.cardTitulo}>
                  Detalhamento — {resumoAtivo.rotuloMes}
                </Text>

                <Text
                  style={[
                    styles.saldoMes,
                    {
                      color:
                        resumoAtivo.saldoLiquido >= 0 ? '#22C55E' : '#EF4444',
                    },
                  ]}
                >
                  {formatarMoeda(resumoAtivo.saldoLiquido)}
                </Text>

                <View style={styles.linhaTotais}>
                  <View style={styles.boxTotais}>
                    <Text style={styles.labelPequeno}>Entradas</Text>
                    <Text style={styles.entradaTexto}>
                      + {formatarMoeda(resumoAtivo.entradas)}
                    </Text>
                  </View>
                  <View style={styles.boxTotais}>
                    <Text style={styles.labelPequeno}>Saídas</Text>
                    <Text style={styles.saidaTexto}>
                      - {formatarMoeda(resumoAtivo.saidas)}
                    </Text>
                  </View>
                </View>

                <Text style={styles.infoExtra}>
                  Lançamentos no mês: {resumoAtivo.quantidade} • Comprovantes:{' '}
                  {resumoAtivo.comComprovante}
                </Text>

                <View style={styles.listaCategorias}>
                  {Object.entries(resumoAtivo.porCategoria).map(
                    ([cat, val]) => (
                      <View key={cat} style={styles.linhaCategoria}>
                        <Text style={styles.categoriaNome}>{cat}</Text>
                        <Text style={styles.categoriaValor}>
                          {formatarMoeda(val)}
                        </Text>
                      </View>
                    )
                  )}
                </View>

                <TouchableOpacity
                  style={styles.botaoExportar}
                  onPress={exportarResumoMensal}
                >
                  <Text style={styles.botaoTexto}>
                    Exportar / Partilhar Resumo do Mês
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}

        <TouchableOpacity
          style={styles.botaoSecundario}
          onPress={() => Linking.openURL('https://supabase.com/dashboard')}
        >
          <Text style={styles.botaoTexto}>Abrir Painel do Supabase</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  content: {
    padding: 16,
    paddingBottom: 32,
    gap: 12,
  },
  topoLinha: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  titulo: {
    fontSize: 22,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  subtitulo: {
    fontSize: 13,
    color: '#94A3B8',
  },
  botaoAtualizar: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  botaoTextoPequeno: {
    color: '#38BDF8',
    fontSize: 12,
    fontWeight: '700',
  },
  cardCentro: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
    gap: 8,
  },
  textoSecundario: {
    color: '#94A3B8',
    fontSize: 13,
  },
  listaMeses: {
    gap: 8,
    paddingVertical: 2,
  },
  chipMes: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  chipMesAtivo: {
    backgroundColor: '#0284C7',
    borderColor: '#0284C7',
  },
  chipMesTexto: {
    color: '#CBD5E1',
    fontWeight: '700',
    fontSize: 13,
  },
  chipMesTextoAtivo: {
    color: '#FFFFFF',
  },
  card: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  cardTitulo: {
    fontSize: 16,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  saldoMes: {
    fontSize: 26,
    fontWeight: '800',
  },
  linhaTotais: {
    flexDirection: 'row',
    gap: 10,
  },
  boxTotais: {
    flex: 1,
    backgroundColor: '#0F172A',
    borderRadius: 8,
    padding: 10,
    gap: 2,
  },
  labelPequeno: {
    fontSize: 12,
    color: '#94A3B8',
  },
  entradaTexto: {
    color: '#22C55E',
    fontWeight: '700',
    fontSize: 14,
  },
  saidaTexto: {
    color: '#EF4444',
    fontWeight: '700',
    fontSize: 14,
  },
  infoExtra: {
    color: '#CBD5E1',
    fontSize: 12,
  },
  listaCategorias: {
    gap: 6,
    backgroundColor: '#0F172A',
    borderRadius: 8,
    padding: 10,
  },
  linhaCategoria: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  categoriaNome: {
    color: '#CBD5E1',
    fontSize: 13,
    fontWeight: '600',
  },
  categoriaValor: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
  },
  botaoExportar: {
    backgroundColor: '#0F766E',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 4,
  },
  botaoSecundario: {
    backgroundColor: '#0284C7',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  botaoTexto: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
});