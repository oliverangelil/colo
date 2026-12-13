import { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
} from 'react-native';

import { Text, View } from '@/components/Themed';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import type { GraphNode } from '@/types/colo';

type Props = {
  node: GraphNode | null;
  firstDegreeNodes: GraphNode[];
  onClose: () => void;
  onGraphChanged: () => void;
};

export function NodeDetailModal({
  node,
  firstDegreeNodes,
  onClose,
  onGraphChanged,
}: Props) {
  const { user } = useAuth();
  const [selectedMediatorId, setSelectedMediatorId] = useState<string | null>(
    null
  );
  const [introNote, setIntroNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (!node) return null;

  const isFirst = node.degree === 1;
  const isSecond = node.degree === 2;

  const mutuals = isSecond
    ? firstDegreeNodes.filter((f) => (node.mutual_ids ?? []).includes(f.id))
    : [];

  const effectiveMediatorId =
    selectedMediatorId && mutuals.some((m) => m.id === selectedMediatorId)
      ? selectedMediatorId
      : mutuals[0]?.id ?? null;

  const handleDisconnect = async () => {
    if (!user) return;
    setBusy(true);
    setMessage(null);
    const [a, b] = user.id < node.id ? [user.id, node.id] : [node.id, user.id];
    const { error } = await supabase
      .from('connections')
      .delete()
      .eq('user_a', a)
      .eq('user_b', b);
    setBusy(false);

    if (error) {
      setMessage(`Error: ${error.message}`);
    } else {
      onGraphChanged();
      onClose();
    }
  };

  const handleRequestIntro = async () => {
    if (!effectiveMediatorId) return;
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc('request_intro', {
      p_mediator_id: effectiveMediatorId,
      p_target_id: node.id,
      p_note: introNote.trim(),
    });
    setBusy(false);

    if (error) {
      setMessage(`Error: ${error.message}`);
    } else {
      setIntroNote('');
      setMessage('Intro request sent to your mutual connection!');
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <ScrollView contentContainerStyle={styles.content}>
            <View style={styles.headerRow}>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>
                  {isFirst ? '1st-Degree Connection' : '2nd-Degree (Obfuscated)'}
                </Text>
              </View>
              <Pressable onPress={onClose}>
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>

            <Text style={styles.name}>
              {isFirst ? node.full_name || 'Unnamed Connection' : 'Hidden Identity'}
            </Text>

            {isFirst && (node.met_at || node.met_location) ? (
              <Text style={styles.memory}>
                Met in person
                {node.met_at
                  ? ` on ${new Date(node.met_at).toLocaleDateString()}`
                  : ''}
                {node.met_location ? ` · ${node.met_location}` : ''}
              </Text>
            ) : null}

            {isFirst && (node.appreciation_count ?? 0) > 0 ? (
              <Text style={styles.connectorScore}>
                ★ {node.appreciation_count}{' '}
                {node.appreciation_count === 1
                  ? 'appreciated intro'
                  : 'appreciated intros'}
              </Text>
            ) : null}

            {node.headline ? (
              <Text style={styles.headline}>{node.headline}</Text>
            ) : null}

            {node.job ? (
              <Text style={styles.city}>Role: {node.job}</Text>
            ) : null}

            {node.city ? (
              <Text style={styles.city}>Location: {node.city}</Text>
            ) : null}

            {node.nationality ? (
              <Text style={styles.city}>Nationality: {node.nationality}</Text>
            ) : null}

            {node.bio ? <Text style={styles.bio}>{node.bio}</Text> : null}

            {node.skills && node.skills.length > 0 ? (
              <View style={styles.tagsRow}>
                {node.skills.map((s) => (
                  <View key={`sk-${s}`} style={styles.skillTag}>
                    <Text style={styles.skillTagText}>{s}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            {node.hobbies && node.hobbies.length > 0 ? (
              <View style={styles.tagsRow}>
                {node.hobbies.map((h) => (
                  <View key={`hb-${h}`} style={styles.hobbyTag}>
                    <Text style={styles.hobbyTagText}>{h}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            {node.tags && node.tags.length > 0 ? (
              <View style={styles.tagsRow}>
                {node.tags.map((tag) => (
                  <View key={tag} style={styles.tag}>
                    <Text style={styles.tagText}>#{tag}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            {isSecond && (
              <View style={styles.introBox}>
                <Text style={styles.sectionLabel}>
                  Request an Introduction via:
                </Text>
                <View style={styles.mutualRow}>
                  {mutuals.map((m) => {
                    const active = m.id === effectiveMediatorId;
                    return (
                      <Pressable
                        key={m.id}
                        style={[
                          styles.mutualChip,
                          active && styles.mutualChipActive,
                        ]}
                        onPress={() => setSelectedMediatorId(m.id)}>
                        <Text
                          style={[
                            styles.mutualChipText,
                            active && styles.mutualChipTextActive,
                          ]}>
                          {m.full_name || 'Friend'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <TextInput
                  style={styles.noteInput}
                  placeholder="Optional note for your mutual friend..."
                  placeholderTextColor="#888"
                  value={introNote}
                  onChangeText={setIntroNote}
                  multiline
                />

                <Pressable
                  style={[styles.primaryBtn, busy && styles.disabled]}
                  onPress={handleRequestIntro}
                  disabled={busy || !effectiveMediatorId}>
                  {busy ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.primaryBtnText}>
                      Request Introduction
                    </Text>
                  )}
                </Pressable>
              </View>
            )}

            {isFirst && (
              <Pressable
                style={[styles.dangerBtn, busy && styles.disabled]}
                onPress={handleDisconnect}
                disabled={busy}>
                <Text style={styles.dangerBtnText}>Remove Connection</Text>
              </Pressable>
            )}

            {message ? <Text style={styles.message}>{message}</Text> : null}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '80%',
    backgroundColor: '#ffffff',
  },
  content: {
    padding: 20,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  badge: {
    backgroundColor: '#eff6ff',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: {
    color: '#2563eb',
    fontSize: 12,
    fontWeight: '600',
  },
  closeText: {
    color: '#2563eb',
    fontSize: 15,
    fontWeight: '600',
  },
  name: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0f172a',
  },
  memory: {
    fontSize: 12,
    fontWeight: '600',
    color: '#059669',
  },
  connectorScore: {
    fontSize: 12,
    fontWeight: '600',
    color: '#d97706',
  },
  headline: {
    fontSize: 15,
    fontWeight: '500',
    color: '#334155',
  },
  city: {
    fontSize: 13,
    color: '#64748b',
  },
  bio: {
    fontSize: 14,
    color: '#334155',
    lineHeight: 20,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    backgroundColor: 'transparent',
    marginTop: 4,
  },
  tag: {
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  tagText: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '500',
  },
  skillTag: {
    backgroundColor: '#eff6ff',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  skillTagText: {
    fontSize: 12,
    color: '#1d4ed8',
    fontWeight: '500',
  },
  hobbyTag: {
    backgroundColor: '#fef3c7',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  hobbyTagText: {
    fontSize: 12,
    color: '#92400e',
    fontWeight: '500',
  },
  introBox: {
    marginTop: 10,
    gap: 10,
    backgroundColor: 'transparent',
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  mutualRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    backgroundColor: 'transparent',
  },
  mutualChip: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  mutualChipActive: {
    backgroundColor: '#2563eb',
    borderColor: '#2563eb',
  },
  mutualChipText: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '500',
  },
  mutualChipTextActive: {
    color: '#ffffff',
  },
  noteInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    padding: 10,
    minHeight: 64,
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#f8fafc',
  },
  primaryBtn: {
    backgroundColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  dangerBtn: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#dc2626',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  dangerBtnText: {
    color: '#dc2626',
    fontSize: 14,
    fontWeight: '600',
  },
  disabled: { opacity: 0.6 },
  message: {
    fontSize: 13,
    color: '#16a34a',
    textAlign: 'center',
    marginTop: 4,
  },
});
