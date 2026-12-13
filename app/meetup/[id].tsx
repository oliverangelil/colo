import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
} from 'react-native';

import { ProximityModal } from '@/components/ProximityModal';
import { Text, View } from '@/components/Themed';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import type { MeetupSummary } from '@/types/colo';

export default function MeetupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();

  const [meetup, setMeetup] = useState<MeetupSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showProposeForm, setShowProposeForm] = useState(false);
  const [proximityOpen, setProximityOpen] = useState(false);

  const [proposedAt, setProposedAt] = useState('');
  const [locationName, setLocationName] = useState('');
  const [recognitionCue, setRecognitionCue] = useState('');

  const loadMeetup = useCallback(async () => {
    if (!id) return;
    setError(null);
    const { data, error: rpcErr } = await supabase.rpc('get_my_meetups');
    if (rpcErr) {
      setError(rpcErr.message);
    } else {
      const found = ((data ?? []) as MeetupSummary[]).find(
        (m) => m.intro_request_id === id
      );
      setMeetup(found ?? null);
    }
    setLoading(false);
  }, [id]);

  useEffect(() => {
    loadMeetup();
  }, [loadMeetup]);

  const handlePropose = async () => {
    if (!id || !proposedAt.trim() || !locationName.trim()) {
      setError('Please enter both a date/time and a public place.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: rpcErr } = await supabase.rpc('propose_meetup', {
      p_intro_request_id: id,
      p_proposed_at: proposedAt.trim(),
      p_location_name: locationName.trim(),
      p_recognition_cue: recognitionCue.trim(),
    });
    setBusy(false);
    if (rpcErr) {
      setError(rpcErr.message);
    } else {
      setProposedAt('');
      setLocationName('');
      setRecognitionCue('');
      setShowProposeForm(false);
      loadMeetup();
    }
  };

  const handleRespond = async (proposalId: string, accept: boolean) => {
    setBusy(true);
    setError(null);
    const { error: rpcErr } = await supabase.rpc('respond_meetup_proposal', {
      p_proposal_id: proposalId,
      p_accept: accept,
    });
    setBusy(false);
    if (rpcErr) {
      setError(rpcErr.message);
    } else {
      loadMeetup();
    }
  };

  const handleAppreciate = async () => {
    if (!id) return;
    setBusy(true);
    setError(null);
    const { error: rpcErr } = await supabase.rpc('appreciate_intro', {
      p_intro_request_id: id,
    });
    setBusy(false);
    if (rpcErr) {
      setError(rpcErr.message);
    } else {
      loadMeetup();
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#2563eb" />
      </View>
    );
  }

  if (!meetup) {
    return (
      <View style={styles.center}>
        <Text style={styles.muted}>Meetup not found.</Text>
      </View>
    );
  }

  const isMediator = user?.id === meetup.mediator_id;
  const isPairMember =
    user?.id === meetup.requester_id || user?.id === meetup.target_id;
  const otherDisplayName =
    user?.id === meetup.requester_id
      ? meetup.target_display_name
      : meetup.requester_display_name;

  const acceptedProposal = meetup.proposals.find(
    (p) => p.status === 'accepted'
  );
  const openProposal = meetup.proposals.find((p) => p.status === 'proposed');

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled">
      {/* Header Banner */}
      <View style={styles.banner}>
        <Text style={styles.bannerTitle}>
          {isMediator
            ? `${meetup.requester_display_name} ↔ ${meetup.target_display_name}`
            : `Meeting ${otherDisplayName}`}
        </Text>
        <Text style={styles.bannerSub}>
          {isMediator
            ? meetup.ac_connected
              ? 'You introduced them — they have now met in person!'
              : 'You introduced them — meetup details stay private between them.'
            : `Introduced by ${meetup.mediator_name} · ${
                meetup.ac_connected
                  ? 'Connected in person — identities revealed!'
                  : 'Names stay hidden until you complete the in-person handshake.'
              }`}
        </Text>
      </View>

      {/* Already connected in person */}
      {meetup.ac_connected && (
        <View style={styles.successCard}>
          <Text style={styles.successTitle}>You met in person!</Text>
          <Text style={styles.bodyText}>
            {meetup.requester_display_name} and {meetup.target_display_name} are
            now 1st-degree connections on the graph.
          </Text>
          {isPairMember &&
            (meetup.i_appreciated ? (
              <Text style={styles.appreciatedText}>
                ★ You appreciated {meetup.mediator_name} for this intro
              </Text>
            ) : (
              <Pressable
                accessibilityRole="button"
                style={[styles.secondaryBtn, busy && styles.disabled]}
                disabled={busy}
                onPress={handleAppreciate}>
                <Text style={styles.secondaryBtnText}>
                  ★ Appreciate {meetup.mediator_name} for this Intro
                </Text>
              </Pressable>
            ))}
        </View>
      )}

      {/* Confirmed Meetup Card (only while upcoming, before meeting in person) */}
      {!meetup.ac_connected && acceptedProposal && (
        <View style={styles.confirmedCard}>
          <Text style={styles.badgeGreen}>Confirmed Meetup</Text>
          <Text style={styles.cardHeading}>{acceptedProposal.location_name}</Text>
          <Text style={styles.cardTime}>{acceptedProposal.proposed_at}</Text>
          {acceptedProposal.recognition_cue ? (
            <Text style={styles.cueText}>
              Recognition cue: "{acceptedProposal.recognition_cue}"
            </Text>
          ) : null}

          {isPairMember && !meetup.ac_connected && (
            <>
              <Pressable
                accessibilityRole="button"
                style={styles.primaryBtn}
                onPress={() => setProximityOpen(true)}>
                <Text style={styles.primaryBtnText}>
                  We're Here — Connect Nearby
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                style={styles.secondaryBtn}
                onPress={() => setShowProposeForm(true)}>
                <Text style={styles.secondaryBtnText}>
                  Propose New Time & Place
                </Text>
              </Pressable>
            </>
          )}
        </View>
      )}

      {/* Pending Proposal */}
      {!meetup.ac_connected && !acceptedProposal && openProposal && (
        <View style={styles.card}>
          <Text style={styles.badgeAmber}>
            {openProposal.proposer_id === user?.id
              ? 'Waiting for response'
              : 'Proposed Time & Place'}
          </Text>
          <Text style={styles.cardHeading}>{openProposal.location_name}</Text>
          <Text style={styles.cardTime}>{openProposal.proposed_at}</Text>
          {openProposal.recognition_cue ? (
            <Text style={styles.cueText}>
              Recognition cue: "{openProposal.recognition_cue}"
            </Text>
          ) : null}

          {isPairMember && openProposal.proposer_id !== user?.id && (
            <View style={styles.actionRow}>
              <Pressable
                accessibilityRole="button"
                style={[styles.primaryBtn, styles.flexBtn]}
                disabled={busy}
                onPress={() => handleRespond(openProposal.id, true)}>
                <Text style={styles.primaryBtnText}>Accept</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                style={[styles.secondaryBtn, styles.flexBtn]}
                disabled={busy}
                onPress={() => setShowProposeForm(true)}>
                <Text style={styles.secondaryBtnText}>Counter-Propose</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                style={styles.declineBtn}
                disabled={busy}
                onPress={() => handleRespond(openProposal.id, false)}>
                <Text style={styles.declineText}>Decline</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {/* No active proposal yet (or counter-proposing / rescheduling) */}
      {isPairMember &&
        !meetup.ac_connected &&
        ((!acceptedProposal && !openProposal) || showProposeForm) && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              {openProposal || acceptedProposal
                ? 'Propose a New Time & Place'
                : 'Propose a Time & Place to Meet'}
            </Text>
            <Text style={styles.muted}>
              Keep it in a public spot. No names or contact info needed.
            </Text>

            <Text style={styles.label}>Date & Time</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Thu 4:00 PM"
              placeholderTextColor="#888"
              value={proposedAt}
              onChangeText={setProposedAt}
            />

            <Text style={styles.label}>Public Place</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Blue Bottle Coffee, Mint Plaza"
              placeholderTextColor="#888"
              value={locationName}
              onChangeText={setLocationName}
            />

            <Text style={styles.label}>Recognition Cue (optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Wearing a green jacket by the window"
              placeholderTextColor="#888"
              value={recognitionCue}
              onChangeText={setRecognitionCue}
            />

            <Pressable
              accessibilityRole="button"
              style={[styles.primaryBtn, busy && styles.disabled]}
              disabled={busy}
              onPress={handlePropose}>
              {busy ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.primaryBtnText}>Send Meetup Proposal</Text>
              )}
            </Pressable>
          </View>
        )}

      {/* Mediator read-only note */}
      {isMediator && !meetup.ac_connected && !acceptedProposal && !openProposal && (
        <View style={styles.card}>
          <Text style={styles.muted}>
            Waiting for {meetup.requester_display_name} or{' '}
            {meetup.target_display_name} to propose a time and place to meet.
          </Text>
        </View>
      )}

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <ProximityModal
        visible={proximityOpen}
        onClose={() => setProximityOpen(false)}
        onConnected={loadMeetup}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  container: {
    padding: 16,
    paddingBottom: 48,
    gap: 14,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  banner: {
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#2563eb14',
    gap: 4,
  },
  bannerTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  bannerSub: {
    fontSize: 13,
    opacity: 0.75,
  },
  card: {
    borderWidth: 1,
    borderColor: '#88888833',
    borderRadius: 14,
    padding: 16,
    gap: 10,
  },
  confirmedCard: {
    borderWidth: 1.5,
    borderColor: '#10b981',
    backgroundColor: '#10b9810f',
    borderRadius: 14,
    padding: 16,
    gap: 8,
  },
  successCard: {
    borderWidth: 1,
    borderColor: '#2563eb44',
    backgroundColor: '#2563eb10',
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  successTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#2563eb',
  },
  appreciatedText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#d97706',
    marginTop: 4,
  },
  badgeGreen: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
    textTransform: 'uppercase',
  },
  badgeAmber: {
    fontSize: 12,
    fontWeight: '700',
    color: '#d97706',
    textTransform: 'uppercase',
  },
  cardHeading: {
    fontSize: 20,
    fontWeight: '700',
  },
  cardTime: {
    fontSize: 15,
    fontWeight: '500',
    opacity: 0.85,
  },
  cueText: {
    fontSize: 13,
    fontStyle: 'italic',
    opacity: 0.75,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    opacity: 0.8,
  },
  input: {
    borderWidth: 1,
    borderColor: '#44444433',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#111',
    backgroundColor: '#f7f7f8',
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
    backgroundColor: 'transparent',
  },
  flexBtn: {
    flex: 1,
    minWidth: 110,
  },
  primaryBtn: {
    backgroundColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  secondaryBtnText: {
    color: '#2563eb',
    fontSize: 14,
    fontWeight: '600',
  },
  declineBtn: {
    borderWidth: 1,
    borderColor: '#94a3b8',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  declineText: {
    fontSize: 14,
    fontWeight: '600',
    opacity: 0.8,
  },
  bodyText: {
    fontSize: 14,
    opacity: 0.85,
  },
  muted: {
    fontSize: 13,
    opacity: 0.65,
  },
  errorText: {
    color: '#dc2626',
    fontSize: 14,
    textAlign: 'center',
  },
  disabled: { opacity: 0.6 },
});
