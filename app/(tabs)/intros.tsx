import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
} from 'react-native';

import { Text, View } from '@/components/Themed';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import type { IntroStatus, MeetupSummary } from '@/types/colo';

type RawIntroRequest = {
  id: string;
  requester_id: string;
  mediator_id: string;
  target_id: string;
  requester_note: string;
  mediator_note: string;
  status: IntroStatus;
  created_at: string;
};

export default function IntrosScreen() {
  const { user } = useAuth();
  const router = useRouter();

  const [requests, setRequests] = useState<RawIntroRequest[]>([]);
  const [meetups, setMeetups] = useState<MeetupSummary[]>([]);
  const [nameMap, setNameMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!user) return;

    // Lazily expire stale (>14-day) intro requests & meetup proposals
    await supabase.rpc('expire_stale_intros');

    const [reqRes, meetupRes] = await Promise.all([
      supabase
        .from('intro_requests')
        .select('*')
        .order('created_at', { ascending: false }),
      supabase.rpc('get_my_meetups'),
    ]);

    const reqRows = (reqRes.data ?? []) as RawIntroRequest[];
    setRequests(reqRows);
    setMeetups((meetupRes.data ?? []) as MeetupSummary[]);

    const ids = Array.from(
      new Set(
        reqRows.flatMap((r) => [r.requester_id, r.mediator_id, r.target_id])
      )
    );
    if (ids.length > 0) {
      const { data: profs } = await supabase
        .from('profiles')
        .select('id, full_name')
        .in('id', ids);
      const map: Record<string, string> = {};
      for (const p of profs ?? []) {
        map[p.id] = p.full_name || 'Friend';
      }
      setNameMap(map);
    }

    setLoading(false);
    setRefreshing(false);
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleMediatorAction = async (requestId: string, approve: boolean) => {
    setBusyId(requestId);
    await supabase.rpc('respond_intro_mediator', {
      p_request_id: requestId,
      p_approve: approve,
      p_mediator_note: '',
    });
    setBusyId(null);
    loadData();
  };

  const handleTargetAction = async (requestId: string, approve: boolean) => {
    setBusyId(requestId);
    await supabase.rpc('respond_intro_target', {
      p_request_id: requestId,
      p_approve: approve,
    });
    setBusyId(null);
    await loadData();
    if (approve) {
      router.push(`/meetup/${requestId}`);
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#2563eb" />
      </View>
    );
  }

  const pairKey = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const activeMeetupPairs = new Set(
    meetups.map((m) => pairKey(m.requester_id, m.target_id))
  );

  const mediatorInbox = requests.filter(
    (r) =>
      r.mediator_id === user?.id &&
      r.status === 'pending_mediator' &&
      !activeMeetupPairs.has(pairKey(r.requester_id, r.target_id))
  );
  const targetInbox = requests.filter(
    (r) =>
      r.target_id === user?.id &&
      r.status === 'pending_target' &&
      !activeMeetupPairs.has(pairKey(r.requester_id, r.target_id))
  );
  const sentRequests = requests.filter(
    (r) =>
      r.requester_id === user?.id &&
      r.status !== 'accepted' &&
      !activeMeetupPairs.has(pairKey(r.requester_id, r.target_id))
  );

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadData();
          }}
        />
      }>
      {/* Action Required: Mediator */}
      {mediatorInbox.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Intros to Forward (You Mediate)</Text>
          {mediatorInbox.map((req) => (
            <View key={req.id} style={styles.card}>
              <Text style={styles.cardTitle}>
                {nameMap[req.requester_id] ?? 'Connection'} wants an intro to{' '}
                {nameMap[req.target_id] ?? 'Connection'}
              </Text>
              {req.requester_note ? (
                <Text style={styles.note}>"{req.requester_note}"</Text>
              ) : null}
              <View style={styles.actionRow}>
                <Pressable
                  accessibilityRole="button"
                  style={styles.acceptBtn}
                  disabled={busyId === req.id}
                  onPress={() => handleMediatorAction(req.id, true)}>
                  <Text style={styles.acceptText}>Approve & Forward</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  style={styles.declineBtn}
                  disabled={busyId === req.id}
                  onPress={() => handleMediatorAction(req.id, false)}>
                  <Text style={styles.declineText}>Decline</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </View>
      )}

      {/* Action Required: Target */}
      {targetInbox.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Incoming Introductions</Text>
          {targetInbox.map((req) => {
            const mediatorName = nameMap[req.mediator_id] ?? 'your connection';
            return (
              <View key={req.id} style={styles.card}>
                <Text style={styles.cardTitle}>
                  {mediatorName} wants to introduce you to Connection of{' '}
                  {mediatorName}
                </Text>
                {req.requester_note ? (
                  <Text style={styles.note}>"{req.requester_note}"</Text>
                ) : null}
                <View style={styles.actionRow}>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.acceptBtn}
                    disabled={busyId === req.id}
                    onPress={() => handleTargetAction(req.id, true)}>
                    <Text style={styles.acceptText}>
                      Accept & Arrange Meetup
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.declineBtn}
                    disabled={busyId === req.id}
                    onPress={() => handleTargetAction(req.id, false)}>
                    <Text style={styles.declineText}>Decline</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* Active Intros & Meetups */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Meetups & Active Intros</Text>
        {meetups.length === 0 ? (
          <Text style={styles.empty}>
            No active meetups yet. Tap a 2nd-degree node on the Graph tab to
            request an introduction.
          </Text>
        ) : (
          meetups.map((m) => {
            const isMediator = user?.id === m.mediator_id;

            if (isMediator) {
              const stageLabel =
                m.ac_connected || m.meetup_stage === 'connected'
                  ? 'Met in person!'
                  : m.meetup_stage === 'confirmed'
                    ? 'Meetup confirmed'
                    : 'Scheduling a meetup';
              const appreciatedLabel =
                (m.appreciation_count ?? 0) > 0
                  ? ` · ★ Appreciated (${m.appreciation_count})`
                  : '';

              return (
                <View key={m.intro_request_id} style={styles.card}>
                  <Text style={styles.cardTitle}>
                    {m.requester_display_name} ↔ {m.target_display_name}
                  </Text>
                  <Text style={styles.subText}>
                    You introduced them · {stageLabel}
                    {appreciatedLabel}
                  </Text>
                </View>
              );
            }

            const confirmed = m.proposals.find((p) => p.status === 'accepted');
            const open = m.proposals.find((p) => p.status === 'proposed');
            const statusLine = m.ac_connected
              ? 'Met in person — identities revealed'
              : confirmed
                ? `Confirmed: ${confirmed.proposed_at} · ${confirmed.location_name}`
                : open
                  ? `Proposed: ${open.proposed_at} · ${open.location_name}`
                  : 'Tap to propose a time & place';

            return (
              <Pressable
                key={m.intro_request_id}
                accessibilityRole="button"
                style={styles.meetupCard}
                onPress={() => router.push(`/meetup/${m.intro_request_id}`)}>
                <Text style={styles.cardTitle}>
                  {m.requester_display_name} ↔ {m.target_display_name}
                </Text>
                <Text style={styles.subText}>
                  via {m.mediator_name} · {statusLine}
                </Text>
              </Pressable>
            );
          })
        )}
      </View>

      {/* Sent Pending/Declined Requests */}
      {sentRequests.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Sent Requests</Text>
          {sentRequests.map((req) => {
            const mediatorName = nameMap[req.mediator_id] ?? 'mutual friend';
            return (
              <View key={req.id} style={styles.card}>
                <Text style={styles.cardTitle}>
                  Intro to Connection of {mediatorName}
                </Text>
                <Text style={styles.subText}>Status: {req.status}</Text>
              </View>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    padding: 16,
    paddingBottom: 48,
    gap: 20,
    maxWidth: 640,
    width: '100%',
    alignSelf: 'center',
  },
  section: {
    gap: 10,
    backgroundColor: 'transparent',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  empty: {
    fontSize: 14,
    opacity: 0.65,
    lineHeight: 20,
  },
  card: {
    borderWidth: 1,
    borderColor: '#88888833',
    borderRadius: 12,
    padding: 14,
    gap: 8,
  },
  meetupCard: {
    borderWidth: 1,
    borderColor: '#2563eb44',
    backgroundColor: '#2563eb0d',
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  note: {
    fontSize: 14,
    fontStyle: 'italic',
    opacity: 0.8,
  },
  subText: {
    fontSize: 12,
    opacity: 0.7,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
    backgroundColor: 'transparent',
  },
  acceptBtn: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  acceptText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  declineBtn: {
    borderWidth: 1,
    borderColor: '#94a3b8',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  declineText: {
    fontSize: 13,
    fontWeight: '600',
    opacity: 0.8,
  },
});
