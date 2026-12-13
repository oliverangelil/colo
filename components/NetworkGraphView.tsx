import { useMemo, useState } from 'react';
import {
  LayoutChangeEvent,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, G, Line, Text as SvgText } from 'react-native-svg';

import type { GraphNode, NetworkGraph } from '@/types/colo';

type PositionedNode = GraphNode & {
  x: number;
  y: number;
};

type Props = {
  graph: NetworkGraph;
  matchedNodeIds?: Set<string> | null;
  onSelectNode: (node: GraphNode) => void;
};

function computeForceLayout(
  graph: NetworkGraph,
  width: number,
  height: number
): Map<string, PositionedNode> {
  const cx = width / 2;
  const cy = height / 2;
  const map = new Map<string, PositionedNode>();

  const nodes = graph.nodes;
  if (nodes.length === 0) return map;

  // Deterministic initial placement by degree ring
  const degreeCounts = new Map<number, number>();
  const degreeIndices = new Map<number, number>();
  for (const n of nodes) {
    degreeCounts.set(n.degree, (degreeCounts.get(n.degree) ?? 0) + 1);
  }

  for (const n of nodes) {
    if (n.degree === 0) {
      map.set(n.id, { ...n, x: cx, y: cy });
      continue;
    }
    const idx = degreeIndices.get(n.degree) ?? 0;
    degreeIndices.set(n.degree, idx + 1);
    const total = degreeCounts.get(n.degree) ?? 1;
    const angle = (idx / total) * Math.PI * 2 + n.degree * 0.7;
    const radius = Math.min(n.degree, 4) * 95;
    map.set(n.id, {
      ...n,
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
    });
  }

  // Lightweight force-directed relaxation (60 iterations)
  const list = Array.from(map.values());
  const repulsion = 3800;
  const springLength = 95;
  const springK = 0.04;
  const centerGravity = 0.015;

  for (let iter = 0; iter < 60; iter++) {
    const forces = new Map<string, { fx: number; fy: number }>();
    for (const n of list) {
      forces.set(n.id, { fx: 0, fy: 0 });
    }

    // Node-node repulsion
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const distSq = Math.max(dx * dx + dy * dy, 25);
        const dist = Math.sqrt(distSq);
        const f = repulsion / distSq;
        const fx = (dx / dist) * f;
        const fy = (dy / dist) * f;
        forces.get(a.id)!.fx -= fx;
        forces.get(a.id)!.fy -= fy;
        forces.get(b.id)!.fx += fx;
        forces.get(b.id)!.fy += fy;
      }
    }

    // Edge spring attraction
    for (const edge of graph.edges) {
      const a = map.get(edge.source);
      const b = map.get(edge.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 1);
      const disp = dist - springLength;
      const fx = (dx / dist) * disp * springK;
      const fy = (dy / dist) * disp * springK;
      forces.get(a.id)!.fx += fx;
      forces.get(a.id)!.fy += fy;
      forces.get(b.id)!.fx -= fx;
      forces.get(b.id)!.fy -= fy;
    }

    // Apply forces (keep degree 0 anchored near center)
    for (const n of list) {
      if (n.degree === 0) {
        n.x = cx;
        n.y = cy;
        continue;
      }
      const f = forces.get(n.id)!;
      f.fx += (cx - n.x) * centerGravity;
      f.fy += (cy - n.y) * centerGravity;
      n.x += Math.max(-18, Math.min(18, f.fx));
      n.y += Math.max(-18, Math.min(18, f.fy));
    }
  }

  return map;
}

function getNodeRadius(degree: number): number {
  if (degree === 0) return 22;
  if (degree === 1) return 18;
  if (degree === 2) return 15;
  return 9;
}

function getNodeColor(degree: number): string {
  if (degree === 0) return '#2563eb';
  if (degree === 1) return '#10b981';
  if (degree === 2) return '#f59e0b';
  return '#94a3b8';
}

function getNodeLabel(node: GraphNode): string {
  if (node.degree === 0) return 'You';
  if (node.degree === 1) {
    const first = (node.full_name || 'Friend').split(' ')[0];
    return first.slice(0, 12);
  }
  if (node.degree === 2) {
    if (node.tags && node.tags.length > 0) {
      return `#${node.tags[0].slice(0, 10)}`;
    }
    return '2nd deg';
  }
  return '';
}

export function NetworkGraphView({
  graph,
  matchedNodeIds = null,
  onSelectNode,
}: Props) {
  const [size, setSize] = useState({ width: 380, height: 520 });

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setSize({ width, height });
    }
  };

  const panGesture = Gesture.Pan()
    .onUpdate((e) => {
      translateX.value = savedX.value + e.translationX;
      translateY.value = savedY.value + e.translationY;
    })
    .onEnd(() => {
      savedX.value = translateX.value;
      savedY.value = translateY.value;
    });

  const pinchGesture = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.max(0.4, Math.min(3, savedScale.value * e.scale));
    })
    .onEnd(() => {
      savedScale.value = scale.value;
    });

  const composed = Gesture.Simultaneous(panGesture, pinchGesture);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const positioned = useMemo(
    () => computeForceLayout(graph, size.width, size.height),
    [graph, size.width, size.height]
  );

  const nodes = Array.from(positioned.values());

  return (
    <View style={styles.container} onLayout={onLayout}>
      <GestureDetector gesture={composed}>
        <Animated.View style={[styles.canvas, animatedStyle]}>
          <Svg
            width={size.width}
            height={size.height}
            pointerEvents="none">
            {/* Edges */}
            {graph.edges.map((edge, idx) => {
              const a = positioned.get(edge.source);
              const b = positioned.get(edge.target);
              if (!a || !b) return null;
              const isClose = a.degree <= 1 && b.degree <= 1;
              const dimmed =
                matchedNodeIds !== null &&
                !matchedNodeIds.has(a.id) &&
                !matchedNodeIds.has(b.id);
              return (
                <Line
                  key={`${edge.source}-${edge.target}-${idx}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={isClose ? '#10b98188' : '#94a3b855'}
                  strokeWidth={isClose ? 2.2 : 1.3}
                  opacity={dimmed ? 0.18 : 1}
                />
              );
            })}

            {/* Nodes */}
            {nodes.map((node) => {
              const r = getNodeRadius(node.degree);
              const fill = getNodeColor(node.degree);
              const label = getNodeLabel(node);
              const isMatched =
                matchedNodeIds !== null && matchedNodeIds.has(node.id);
              const isDimmed =
                matchedNodeIds !== null && !isMatched && node.degree !== 0;

              return (
                <G key={node.id} opacity={isDimmed ? 0.2 : 1}>
                  {isMatched && (
                    <Circle
                      cx={node.x}
                      cy={node.y}
                      r={r + 8}
                      fill="#f59e0b33"
                      stroke="#f59e0b"
                      strokeWidth={2}
                    />
                  )}
                  {node.degree === 0 && (
                    <Circle
                      cx={node.x}
                      cy={node.y}
                      r={r + 6}
                      fill="#2563eb22"
                    />
                  )}
                  <Circle
                    cx={node.x}
                    cy={node.y}
                    r={r}
                    fill={fill}
                    stroke="#ffffff"
                    strokeWidth={node.degree <= 2 ? 2 : 1}
                    strokeDasharray={node.degree === 2 ? '4 2' : undefined}
                  />
                  {node.degree === 2 && (
                    <SvgText
                      x={node.x}
                      y={node.y + 4}
                      fontSize={12}
                      fontWeight="700"
                      fill="#ffffff"
                      textAnchor="middle">
                      ?
                    </SvgText>
                  )}
                  {label ? (
                    <SvgText
                      x={node.x}
                      y={node.y + r + 14}
                      fontSize={11}
                      fontWeight={node.degree === 0 ? '700' : '500'}
                      fill="#64748b"
                      textAnchor="middle">
                      {label}
                    </SvgText>
                  ) : null}
                </G>
              );
            })}
          </Svg>

          {/* Native/Web Pressable hit targets for 1st- and 2nd-degree nodes */}
          {nodes
            .filter((n) => n.degree === 1 || n.degree === 2)
            .map((node) => {
              const hitR = getNodeRadius(node.degree) + 10;
              return (
                <Pressable
                  key={`hit-${node.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={
                    node.degree === 1
                      ? node.full_name || '1st-degree connection'
                      : '2nd-degree connection'
                  }
                  onPress={() => onSelectNode(node)}
                  style={{
                    position: 'absolute',
                    left: node.x - hitR,
                    top: node.y - hitR,
                    width: hitR * 2,
                    height: hitR * 2,
                    borderRadius: hitR,
                  }}
                />
              );
            })}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
  },
  canvas: {
    flex: 1,
  },
});
