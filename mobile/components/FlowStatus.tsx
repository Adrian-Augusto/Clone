import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { colors, font, radius } from '../theme';
import type { FlowState } from '../types/app';
import { ProgressBar } from './ProgressBar';

interface View_ {
  icon?: keyof typeof Ionicons.glyphMap;
  spinner?: boolean;
  tone: 'neutral' | 'danger' | 'success';
  title: string;
  text?: string;
  progress?: number;
}

function describe(state: FlowState): View_ | null {
  switch (state.kind) {
    case 'idle':
      return { icon: 'link-outline', tone: 'neutral', title: 'Aguardando link', text: 'Cole o link de um vídeo do TikTok ou Instagram e toque em Analisar.' };
    case 'analyzing':
      return { spinner: true, tone: 'neutral', title: 'Analisando vídeo…', text: 'Verificando se o conteúdo está disponível.' };
    case 'unavailable':
      return { icon: 'lock-closed-outline', tone: 'danger', title: 'Conteúdo indisponível', text: state.message };
    case 'started':
      return { spinner: true, tone: 'neutral', title: 'Processamento iniciado', text: 'Enviando seu pedido ao servidor.' };
    case 'processing':
      return { spinner: true, tone: 'neutral', title: 'Processando…', text: state.stage || 'Preparando o arquivo.', progress: state.progress / 100 };
    case 'downloading':
      return { spinner: true, tone: 'neutral', title: 'Salvando no aparelho…', text: `${Math.round(state.progress * 100)}%`, progress: state.progress };
    case 'completed':
      return { icon: 'checkmark-circle', tone: 'success', title: 'Download concluído', text: state.savedToGallery ? 'O vídeo foi salvo no app e na sua galeria.' : 'O vídeo está salvo no app. Salve na galeria ou compartilhe.' };
    case 'failed':
      return { icon: 'alert-circle-outline', tone: 'danger', title: 'Falha no processamento', text: state.message };
    case 'ready':
      return null;
  }
}

export function FlowStatus({ state }: { state: FlowState }) {
  const v = describe(state);
  if (!v) return null;
  const tint = v.tone === 'danger' ? colors.danger : v.tone === 'success' ? colors.success : colors.orange;
  const bg = v.tone === 'danger' ? colors.dangerDim : v.tone === 'success' ? colors.successDim : colors.surface;
  return (
    <Animated.View key={state.kind} entering={FadeIn.duration(250)} style={[styles.box, { backgroundColor: bg }]} accessibilityLiveRegion="polite">
      <View style={styles.head}>
        {v.spinner ? <ActivityIndicator color={tint} /> : v.icon ? <Ionicons name={v.icon} size={26} color={tint} /> : null}
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, v.tone !== 'neutral' && { color: tint }]}>{v.title}</Text>
          {v.text ? <Text style={styles.text}>{v.text}</Text> : null}
        </View>
      </View>
      {v.progress !== undefined ? <ProgressBar value={v.progress} /> : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.lg, padding: 16, gap: 14, borderWidth: 1, borderColor: colors.border },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  title: { color: colors.text, fontSize: font.md, fontWeight: '700' },
  text: { color: colors.muted, fontSize: font.sm, marginTop: 3, lineHeight: 19 },
});
