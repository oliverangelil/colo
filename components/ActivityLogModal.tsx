import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
} from 'react-native';

import { Text, View } from '@/components/Themed';
import { supabase } from '@/lib/supabase';
import type { SubgraphActivityItem } from '@/types/colo';

type Props = {
  visible: boolean;
  onClose: () => void;
};

export function ActivityLogModal({ visible, onClose }: Props) {
  const [items, setItems] = useState<SubgraphActivityItem[]>([]);
  const [loading, setLoading] = useState(false);

  const loadActivity = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.rpc('get_subgraph_activity');
    setItems((data ?? []) as SubgraphActivityItem[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (visible) {
      loadActivity();
    }
  }, [visible, loadActivity]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.headerRow}>
            <Text style={styles.title}>Subgraph Activity</Text>
            <Pressable accessibilityRole="button" onPress={onClose}>
              <Text style={styles.closeText}>Close</Text>
            </Pressable>
          </View>
          <Text style={styles.subtitle}>
            Recent growth in your connected network. Names of people you haven't
            met stay hidden.
          </Text>

          {loading ? (
            <ActivityIndicator style={styles.loader} color="#2563eb" />
          ) : items.length === 0 ? (
            <Text style={styles.empty}>
              No connections in your subgraph yet. Meet someone in person to
              start growing!
            </Text>
          ) : (
            <ScrollView contentContainerStyle={styles.list}>
              {items.map((item) => {
                const dateStr = new Date(item.created_at).toLocaleDateString();
                const isMerge =
                  item.merged_subgraph_from != null &&
                  item.merged_subgraph_to != null;
                return (
                  <View
                    key={item.id}
                    style={[styles.row, isMerge && styles.mergeRow]}>
                    {isMerge && (
                      <Text style={styles.mergeBadge}>
                        Subgraph Merge: {item.merged_subgraph_from} →{' '}
                        {item.merged_subgraph_to} people
                      </Text>
                    )}
                    <Text style={styles.rowText}>
                      <Text style={styles.bold}>{item.label_a}</Text> connected
                      with <Text style={styles.bold}>{item.label_b}</Text>
                    </Text>
                    <Text style={styles.rowMeta}>
                      {dateStr}
                      {item.met_location ? ` · ${item.met_location}` : ''}
                    </Text>
                  </View>
                );
              })}
            </ScrollView>
          )}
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
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '75%',
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0f172a',
  },
  closeText: {
    color: '#2563eb',
    fontSize: 15,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 13,
    color: '#64748b',
  },
  loader: {
    marginVertical: 24,
  },
  empty: {
    fontSize: 14,
    color: '#64748b',
    paddingVertical: 20,
    textAlign: 'center',
  },
  list: {
    gap: 10,
    paddingVertical: 6,
  },
  row: {
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    padding: 12,
    gap: 3,
  },
  mergeRow: {
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#93c5fd',
  },
  mergeBadge: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1d4ed8',
    textTransform: 'uppercase',
  },
  rowText: {
    fontSize: 14,
    color: '#0f172a',
  },
  bold: {
    fontWeight: '700',
    color: '#0f172a',
  },
  rowMeta: {
    fontSize: 12,
    color: '#64748b',
  },
});
