import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppButton } from '../components/AppButton';
import { FileActions } from '../components/FileActions';
import { FlowStatus } from '../components/FlowStatus';
import { HistoryRow } from '../components/HistoryRow';
import { LinkInput } from '../components/LinkInput';
import { Logo } from '../components/Logo';
import { QualityPicker } from '../components/QualityPicker';
import { VideoPreviewCard } from '../components/VideoPreviewCard';
import { useDownloadFlow } from '../hooks/useDownloadFlow';
import { useHistory } from '../hooks/useHistory';
import { useSettings } from '../hooks/useSettings';
import { detectPlatform, extractUrl } from '../services/platform';
import { colors, font, radius } from '../theme';

export default function Home() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { url: urlParam } = useLocalSearchParams<{ url?: string }>();
  const { settings, loaded } = useSettings();
  const history = useHistory();
  const flow = useDownloadFlow();
  const { state, analysis } = flow;

  const busy = ['analyzing', 'started', 'processing', 'downloading'].includes(state.kind);
  const selected = analysis?.qualities.find((q) => q.id === flow.quality);

  // Link vindo do histórico ("Baixar novamente").
  const handled = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (urlParam && urlParam !== handled.current) {
      handled.current = urlParam;
      flow.onChangeInput(urlParam);
      void flow.analyze(urlParam);
      router.setParams({ url: undefined });
    }
  }, [urlParam, flow, router]);

  // Colar automaticamente ao abrir (opcional).
  const autoPasted = useRef(false);
  useEffect(() => {
    if (!loaded || autoPasted.current || !settings.autoPaste || urlParam) return;
    autoPasted.current = true;
    void Clipboard.getStringAsync().then((t) => {
      const u = extractUrl(t);
      if (u && detectPlatform(u)) flow.onChangeInput(u);
    });
  }, [loaded, settings.autoPaste, urlParam, flow]);

  const recent = history.items.filter((i) => i.status !== 'processing').slice(0, 3);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 28 }]} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Logo />
          <View style={styles.headerActions}>
            <Link href="/history" asChild>
              <Pressable style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Histórico de downloads">
                <Ionicons name="time-outline" size={22} color={colors.text} />
              </Pressable>
            </Link>
            <Link href="/settings" asChild>
              <Pressable style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Configurações">
                <Ionicons name="settings-outline" size={22} color={colors.text} />
              </Pressable>
            </Link>
          </View>
        </View>

        <Animated.View entering={FadeInDown.duration(350)} style={styles.section}>
          <Text style={styles.h1}>Baixe vídeos{'\n'}<Text style={{ color: colors.orange }}>com facilidade</Text></Text>
          <Text style={styles.sub}>Apenas conteúdo público ou que você tem permissão para baixar.</Text>
          <LinkInput value={flow.input} onChange={flow.onChangeInput} onSubmit={() => void flow.analyze()} editable={!busy} />
          <AppButton
            label="Analisar vídeo"
            icon="search"
            loading={state.kind === 'analyzing'}
            disabled={!flow.input.trim() || busy}
            onPress={() => void flow.analyze()}
          />
        </Animated.View>

        <FlowStatus state={state.kind === 'ready' ? { kind: 'ready', analysisId: state.analysisId } : state} />

        {analysis && ['ready', 'started', 'processing', 'downloading', 'completed', 'failed'].includes(state.kind) ? (
          <View style={styles.section}>
            <VideoPreviewCard analysis={analysis} selected={selected} />
            {state.kind === 'ready' || state.kind === 'failed' ? (
              <>
                <QualityPicker options={analysis.qualities} value={flow.quality} onChange={flow.setQuality} />
                <AppButton label={state.kind === 'failed' ? 'Tentar novamente' : 'Baixar vídeo'} icon="download-outline" onPress={() => void flow.start()} />
              </>
            ) : null}
            {busy && state.kind !== 'analyzing' ? <AppButton label="Cancelar" variant="danger" icon="close" onPress={() => void flow.cancel()} /> : null}
            {state.kind === 'completed' ? (
              <>
                <FileActions uri={state.fileUri} />
                <AppButton label="Baixar outro vídeo" variant="ghost" icon="add" onPress={flow.reset} />
              </>
            ) : null}
          </View>
        ) : null}

        {state.kind === 'unavailable' || (state.kind === 'failed' && !analysis) ? (
          <AppButton label="Tentar com outro link" variant="secondary" onPress={flow.reset} />
        ) : null}

        {recent.length > 0 && state.kind === 'idle' ? (
          <View style={styles.section}>
            <View style={styles.rowBetween}>
              <Text style={styles.h2}>Recentes</Text>
              <Link href="/history" style={styles.link}>Ver tudo</Link>
            </View>
            {recent.map((it) => (
              <HistoryRow
                key={it.id}
                item={it}
                onDelete={() => history.remove(it.id)}
                onRedownload={() => it.sourceUrl && router.setParams({ url: it.sourceUrl })}
              />
            ))}
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, gap: 22 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerActions: { flexDirection: 'row', gap: 10 },
  iconBtn: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  section: { gap: 16 },
  h1: { color: colors.text, fontSize: font.xxl, fontWeight: '800', lineHeight: 38 },
  sub: { color: colors.muted, fontSize: font.sm, lineHeight: 20, marginTop: -6 },
  h2: { color: colors.text, fontSize: font.lg, fontWeight: '700' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  link: { color: colors.orange, fontWeight: '700', fontSize: font.sm },
});
