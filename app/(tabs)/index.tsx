import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
} from 'react-native';

import { ActivityLogModal } from '@/components/ActivityLogModal';
import { NetworkGraphView } from '@/components/NetworkGraphView';
import { NodeDetailModal } from '@/components/NodeDetailModal';
import { ProximityModal } from '@/components/ProximityModal';
import { Text, View } from '@/components/Themed';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import type { GraphNode, NetworkGraph } from '@/types/colo';

function nodeMatchesQuery(node: GraphNode, q: string): boolean {
  if (node.degree !== 1 && node.degree !== 2) return false;
  const fields: string[] = [
    node.full_name ?? '',
    node.headline ?? '',
    node.job ?? '',
    node.city ?? '',
    node.nationality ?? '',
    node.bio ?? '',
    ...(node.tags ?? []),
    ...(node.skills ?? []),
    ...(node.hobbies ?? []),
  ];
  return fields.some((f) => f.toLowerCase().includes(q));
}

export default function GraphScreen() {
  const { session } = useAuth();
  const [graph, setGraph] = useState<NetworkGraph>({ nodes: [], edges: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [proximityOpen, setProximityOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const loadGraph = useCallback(async () => {
    if (!session) return;
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('get_network_graph');
    if (rpcError) {
      setError(rpcError.message);
    } else if (data) {
      setGraph(data as NetworkGraph);
    }
    setLoading(false);
    setRefreshing(false);
  }, [session]);

  // Refresh whenever the Graph tab gains focus
  useFocusEffect(
    useCallback(() => {
      loadGraph();
    }, [loadGraph])
  );

  // Live refresh when connections change in Supabase
  useEffect(() => {
    if (!session) return;
    const channel = supabase
      .channel('graph_connections')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'connections' },
        () => {
          loadGraph();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session, loadGraph]);

  const firstDegreeNodes = graph.nodes.filter((n) => n.degree === 1);
  const stats = graph.stats;

  const matchedNodeIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    const set = new Set<string>();
    for (const node of graph.nodes) {
      if (nodeMatchesQuery(node, q)) {
        set.add(node.id);
      }
    }
    return set;
  }, [graph.nodes, searchQuery]);

  return (
    <View style={styles.container}>
      {/* Pull-down-to-refresh top header (keeps graph canvas pan gesture conflict-free) */}
      <ScrollView
        style={styles.headerScroll}
        contentContainerStyle={styles.headerContent}
        bounces
        alwaysBounceVertical
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadGraph();
            }}
          />
        }>
        {/* Live Subgraph Counters */}
        <View style={styles.statsBar}>
          <View style={styles.statPill}>
            <Text style={styles.statNumber}>
              {stats?.my_subgraph_size ?? Math.max(graph.nodes.length, 1)}
            </Text>
            <Text style={styles.statLabel}>Your Subgraph</Text>
          </View>
          <View style={styles.statPill}>
            <Text style={styles.statNumber}>{stats?.total_subgraphs ?? 1}</Text>
            <Text style={styles.statLabel}>
              {(stats?.total_subgraphs ?? 1) === 1 ? 'Subgraph' : 'Subgraphs'}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            style={styles.activityBtn}
            onPress={() => setActivityOpen(true)}>
            <Text style={styles.activityText}>Activity</Text>
          </Pressable>
        </View>

        {/* Search & Highlight Bar (#1) */}
        <View style={styles.searchBar}>
          <TextInput
            style={styles.searchInput}
            placeholder="Search skills, hobbies, city, tags..."
            placeholderTextColor="#888"
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {matchedNodeIds !== null && (
            <View style={styles.matchBadge}>
              <Text style={styles.matchBadgeText}>
                {matchedNodeIds.size}{' '}
                {matchedNodeIds.size === 1 ? 'match' : 'matches'}
              </Text>
            </View>
          )}
          {searchQuery.length > 0 && (
            <Pressable
              accessibilityRole="button"
              style={styles.clearBtn}
              onPress={() => setSearchQuery('')}>
              <Text style={styles.clearText}>Clear</Text>
            </Pressable>
          )}
        </View>

        {/* Legend */}
        <View style={styles.legendBar}>
          <View style={[styles.dot, { backgroundColor: '#2563eb' }]} />
          <Text style={styles.legendText}>You</Text>
          <View style={[styles.dot, { backgroundColor: '#10b981' }]} />
          <Text style={styles.legendText}>1st</Text>
          <View style={[styles.dot, { backgroundColor: '#f59e0b' }]} />
          <Text style={styles.legendText}>2nd (?)</Text>
          <View style={[styles.dot, { backgroundColor: '#94a3b8' }]} />
          <Text style={styles.legendText}>3rd+</Text>
        </View>
      </ScrollView>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2563eb" />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : (
        <NetworkGraphView
          graph={graph}
          matchedNodeIds={matchedNodeIds}
          onSelectNode={setSelectedNode}
        />
      )}

      {/* Floating Connect Nearby button */}
      <Pressable
        accessibilityRole="button"
        style={styles.fab}
        onPress={() => setProximityOpen(true)}>
        <Text style={styles.fabText}>+ Connect Nearby</Text>
      </Pressable>

      <NodeDetailModal
        node={selectedNode}
        firstDegreeNodes={firstDegreeNodes}
        onClose={() => setSelectedNode(null)}
        onGraphChanged={loadGraph}
      />

      <ProximityModal
        visible={proximityOpen}
        onClose={() => setProximityOpen(false)}
        onConnected={loadGraph}
      />

      <ActivityLogModal
        visible={activityOpen}
        onClose={() => setActivityOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerScroll: {
    flexGrow: 0,
  },
  headerContent: {
    flexGrow: 0,
  },
  statsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 6,
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
    backgroundColor: '#2563eb14',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  statNumber: {
    fontSize: 15,
    fontWeight: '800',
    color: '#2563eb',
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '600',
    opacity: 0.75,
  },
  activityBtn: {
    marginLeft: 'auto',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2563eb44',
  },
  activityText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#2563eb',
  },
  refreshBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#2563eb18',
  },
  refreshText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#2563eb',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  searchInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#88888833',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#f8fafc',
  },
  matchBadge: {
    backgroundColor: '#fef3c7',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  matchBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400e',
  },
  clearBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  clearText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#2563eb',
  },
  legendBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#88888833',
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginLeft: 6,
  },
  legendText: {
    fontSize: 11,
    opacity: 0.7,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  errorText: {
    color: '#dc2626',
    textAlign: 'center',
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 20,
    backgroundColor: '#2563eb',
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  fabText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
});
