import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { formatBytes, formatDuration } from '../services/format';
import { colors, font, radius } from '../theme';
import type { AnalysisResponse, QualityOption } from '../types/api';
import { PlatformBadge } from './PlatformBadge';
import { Thumbnail } from './Thumbnail';

/** Só exibe campos que a plataforma realmente informou. */
export function VideoPreviewCard({ analysis, selected }: { analysis: AnalysisResponse; selected?: QualityOption }) {
  const v = analysis.video ?? {};
  const q = selected ?? analysis.qualities[0];
  const dims = q?.width && q.height ? `${q.width}×${q.height}` : v.width && v.height ? `${v.width}×${v.height}` : undefined;
  const size = formatBytes(q?.sizeBytes);
  const rows: Array<[string, string | undefined]> = [
    ['Duração', formatDuration(v.durationSeconds)],
    ['Resolução', dims],
    ['Formato', analysis.formats[0]?.toUpperCase()],
    ['Tamanho', size ? `${q?.sizeIsApproximate ? '≈ ' : ''}${size}` : undefined],
  ];
  return (
    <Animated.View entering={FadeInDown.duration(320)} style={styles.card}>
      <View style={styles.top}>
        <Thumbnail uri={v.thumbnailUrl} style={styles.thumb} />
        <View style={styles.info}>
          <PlatformBadge platform={analysis.platform} />
          <Text style={styles.title} numberOfLines={3}>{v.title || 'Vídeo sem título'}</Text>
          {v.uploader ? <Text style={styles.uploader} numberOfLines={1}>@{v.uploader}</Text> : null}
        </View>
      </View>
      <View style={styles.meta}>
        {rows.filter(([, val]) => !!val).map(([k, val]) => (
          <View key={k} style={styles.metaItem}>
            <Text style={styles.metaKey}>{k}</Text>
            <Text style={styles.metaVal}>{val}</Text>
          </View>
        ))}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 14 },
  top: { flexDirection: 'row', gap: 14 },
  thumb: { width: 92, height: 124 },
  info: { flex: 1, gap: 8 },
  title: { color: colors.text, fontSize: font.md, fontWeight: '600', lineHeight: 21 },
  uploader: { color: colors.muted, fontSize: font.sm },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metaItem: { backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 8, minWidth: 82 },
  metaKey: { color: colors.faint, fontSize: 11, marginBottom: 2 },
  metaVal: { color: colors.text, fontSize: font.sm, fontWeight: '700' },
});
