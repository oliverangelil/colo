import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
} from 'react-native';

import { Text, View } from '@/components/Themed';
import {
  isNativeBleAvailable,
  requestBlePermissions,
  startBleAdvertising,
  startNearbyBleScan,
  stopBleAdvertising,
  type DiscoveredBlePeer,
} from '@/lib/ble';
import {
  getCurrentLocationAndNearbyPlaces,
  type NearbyPlace,
} from '@/lib/location';
import {
  completeHandshakeWithToken,
  createEphemeralToken,
  type EphemeralToken,
  type HandshakeResult,
} from '@/lib/proximity';

type Props = {
  visible: boolean;
  onClose: () => void;
  onConnected: () => void;
};

export function ProximityModal({ visible, onClose, onConnected }: Props) {
  const [myToken, setMyToken] = useState<EphemeralToken | null>(null);
  const [peerToken, setPeerToken] = useState('');
  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(null);
  const [metLocation, setMetLocation] = useState('');
  const [metCoords, setMetCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [places, setPlaces] = useState<NearbyPlace[]>([]);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<HandshakeResult | null>(null);

  const bleSupported = isNativeBleAvailable();
  const [bleScanning, setBleScanning] = useState(false);
  const [blePeers, setBlePeers] = useState<
    Array<DiscoveredBlePeer & { lastSeenAt: number }>
  >([]);
  const stopBleRef = useRef<(() => void) | null>(null);
  const myTokenRef = useRef<string | null>(null);

  const stopBleSession = useCallback(() => {
    if (stopBleRef.current) {
      stopBleRef.current();
      stopBleRef.current = null;
    }
    stopBleAdvertising().catch(() => {});
    setBleScanning(false);
  }, []);

  const startBleSession = useCallback(async () => {
    setError(null);
    const granted = await requestBlePermissions();
    if (!granted) {
      setError('Bluetooth permission is required to connect with nearby people.');
      return;
    }

    try {
      const tok = await createEphemeralToken();
      setMyToken(tok);
      myTokenRef.current = tok.token;
      await startBleAdvertising(tok.token);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not start Bluetooth broadcast.'
      );
    }

    setBlePeers([]);
    setSelectedPeerId(null);
    setPeerToken('');
    setBleScanning(true);

    stopBleRef.current = startNearbyBleScan(
      (peer) => {
        if (!peer.coloToken) return;
        // Never list our own broadcast
        if (myTokenRef.current && peer.coloToken === myTokenRef.current) return;

        const now = Date.now();
        setBlePeers((prev) => {
          const filtered = prev.filter((p) => p.id !== peer.id);
          return [{ ...peer, lastSeenAt: now }, ...filtered]
            .sort((a, b) => b.rssi - a.rssi)
            .slice(0, 8);
        });
      },
      (msg) => {
        setError(`Bluetooth scan error: ${msg}`);
        setBleScanning(false);
      }
    );
  }, []);

  // Prune stale BLE peers that haven't broadcast in the last 4 seconds
  useEffect(() => {
    if (!bleScanning) return;
    const timer = setInterval(() => {
      const cutoff = Date.now() - 4000;
      setBlePeers((prev) => {
        const next = prev.filter((p) => p.lastSeenAt >= cutoff);
        if (next.length !== prev.length) {
          return next;
        }
        return prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [bleScanning]);

  // Clear selection if the selected peer disappears (e.g. walked away or turned off BT)
  useEffect(() => {
    if (selectedPeerId && !blePeers.some((p) => p.id === selectedPeerId)) {
      setSelectedPeerId(null);
      setPeerToken('');
    }
  }, [blePeers, selectedPeerId]);

  // Automatically start BLE broadcast & scan when opening the modal on real phones
  useEffect(() => {
    if (visible && bleSupported && !result) {
      startBleSession();
    }
    if (!visible) {
      stopBleSession();
    }
  }, [visible, bleSupported, result, startBleSession, stopBleSession]);

  const handleGenerate = async () => {
    setBusy(true);
    setError(null);
    try {
      const tok = await createEphemeralToken();
      setMyToken(tok);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create token');
    } finally {
      setBusy(false);
    }
  };

  const handleDetectLocation = async () => {
    setLocating(true);
    setError(null);
    try {
      const { current, nearby } = await getCurrentLocationAndNearbyPlaces();
      const all = [current, ...nearby];
      setPlaces(all);
      setSelectedPlaceId(current.id);
      setMetLocation(current.name);
      setMetCoords({ lat: current.lat, lng: current.lng });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not detect GPS location.'
      );
    } finally {
      setLocating(false);
    }
  };

  const handleSelectPlace = (place: NearbyPlace) => {
    setSelectedPlaceId(place.id);
    setMetLocation(place.name);
    setMetCoords({ lat: place.lat, lng: place.lng });
  };

  const handleConnect = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await completeHandshakeWithToken(
        peerToken,
        metLocation,
        metCoords?.lat ?? null,
        metCoords?.lng ?? null
      );
      stopBleSession();
      setPeerToken('');
      setSelectedPeerId(null);
      setMetLocation('');
      setMetCoords(null);
      setPlaces([]);
      setSelectedPlaceId(null);
      setResult(res);
      onConnected();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Handshake failed');
    } finally {
      setBusy(false);
    }
  };

  const handleClose = () => {
    stopBleSession();
    setResult(null);
    setError(null);
    onClose();
  };

  const hasAnyOverlap =
    result &&
    (result.overlaps.shared_tags.length > 0 ||
      result.overlaps.shared_skills.length > 0 ||
      result.overlaps.shared_hobbies.length > 0 ||
      result.overlaps.same_city ||
      result.overlaps.same_nationality);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={handleClose}>
      <Pressable style={styles.backdrop} onPress={handleClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled">
            <View style={styles.headerRow}>
              <Text style={styles.title}>Connect Nearby</Text>
              <Pressable accessibilityRole="button" onPress={handleClose}>
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>

            {/* Instant Shared Overlaps & Subgraph Merge Celebration Card */}
            {result ? (
              <View style={styles.overlapCard}>
                {result.subgraph_merge?.merged &&
                result.subgraph_merge.size_after >
                  result.subgraph_merge.size_before ? (
                  <View style={styles.mergeBanner}>
                    <Text style={styles.mergeTitle}>Subgraph Merge!</Text>
                    <Text style={styles.mergeSub}>
                      Your subgraph just jumped from{' '}
                      {result.subgraph_merge.size_before} →{' '}
                      {result.subgraph_merge.size_after} people
                    </Text>
                  </View>
                ) : null}

                <Text style={styles.overlapBadge}>
                  {result.already_connected
                    ? 'Already Connected'
                    : 'Connected In Person!'}
                </Text>
                <Text style={styles.overlapTitle}>
                  You & {result.peer_name || 'your new connection'}
                </Text>
                {result.met_location ? (
                  <Text style={styles.overlapMeta}>
                    Met at {result.met_location}
                  </Text>
                ) : null}

                <Text style={styles.overlapHeading}>
                  Conversation Hooks (Shared Overlaps)
                </Text>

                {hasAnyOverlap ? (
                  <View style={styles.chipWrap}>
                    {result.overlaps.same_city && result.overlaps.city && (
                      <View style={styles.chip}>
                        <Text style={styles.chipText}>
                          City: {result.overlaps.city}
                        </Text>
                      </View>
                    )}
                    {result.overlaps.same_nationality &&
                      result.overlaps.nationality && (
                        <View style={styles.chip}>
                          <Text style={styles.chipText}>
                            Nationality: {result.overlaps.nationality}
                          </Text>
                        </View>
                      )}
                    {result.overlaps.shared_skills.map((s) => (
                      <View key={`sk-${s}`} style={styles.chip}>
                        <Text style={styles.chipText}>Skill: {s}</Text>
                      </View>
                    ))}
                    {result.overlaps.shared_hobbies.map((h) => (
                      <View key={`hb-${h}`} style={styles.chip}>
                        <Text style={styles.chipText}>Hobby: {h}</Text>
                      </View>
                    ))}
                    {result.overlaps.shared_tags.map((t) => (
                      <View key={`tg-${t}`} style={styles.chip}>
                        <Text style={styles.chipText}>#{t}</Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.desc}>
                    No exact attribute overlaps yet — ask them what they're
                    building!
                  </Text>
                )}

                <Pressable
                  accessibilityRole="button"
                  style={styles.primaryBtn}
                  onPress={handleClose}>
                  <Text style={styles.primaryBtnText}>Back to Graph</Text>
                </Pressable>
              </View>
            ) : (
              <>
                {bleSupported ? (
                  /* Native Phone BLE Experience (Zero manual codes!) */
                  <View style={styles.section}>
                    <View style={styles.bleStatusRow}>
                      {bleScanning && (
                        <ActivityIndicator size="small" color="#2563eb" />
                      )}
                      <Text style={styles.desc}>
                        {bleScanning
                          ? 'Looking for nearby colo users via Bluetooth... Keep both phones open and close together.'
                          : 'Bluetooth scan paused.'}
                      </Text>
                    </View>

                    {blePeers.length === 0 ? (
                      <View style={styles.emptyBleBox}>
                        <Text style={styles.emptyBleText}>
                          No nearby colo users detected yet. Ask the other
                          person to open "+ Connect Nearby" on their phone.
                        </Text>
                      </View>
                    ) : (
                      <View style={styles.placesBox}>
                        {blePeers.map((peer) => {
                          const active = selectedPeerId === peer.id;
                          return (
                            <Pressable
                              key={peer.id}
                              accessibilityRole="button"
                              style={[
                                styles.placeRow,
                                active && styles.placeRowActive,
                              ]}
                              onPress={() => {
                                if (peer.coloToken) {
                                  setSelectedPeerId(peer.id);
                                  setPeerToken(peer.coloToken);
                                }
                              }}>
                              <Text style={styles.placeName}>
                                ● {peer.name}
                              </Text>
                              <Text style={styles.placeSub}>
                                Nearby ({peer.rssi} dBm) ·{' '}
                                {active ? 'Selected' : 'Tap to select'}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                ) : (
                  /* Web / Expo Go Dev Simulator Fallback */
                  <>
                    <Text style={styles.desc}>
                      Dev Simulator Mode (no Bluetooth in browser): exchange a
                      2-minute token between tabs to simulate an in-person
                      handshake.
                    </Text>

                    <View style={styles.section}>
                      <Text style={styles.label}>
                        1. Share your proximity code
                      </Text>
                      {myToken ? (
                        <View style={styles.tokenBox}>
                          <Text selectable style={styles.tokenText}>
                            {myToken.token}
                          </Text>
                          <Text style={styles.expiryText}>
                            Expires in 2 minutes (select & copy)
                          </Text>
                        </View>
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        style={[styles.secondaryBtn, busy && styles.disabled]}
                        onPress={handleGenerate}
                        disabled={busy}>
                        <Text style={styles.secondaryBtnText}>
                          {myToken
                            ? 'Regenerate Code'
                            : 'Generate My Proximity Code'}
                        </Text>
                      </Pressable>
                    </View>

                    <View style={styles.section}>
                      <Text style={styles.label}>
                        2. Enter a nearby person's code
                      </Text>
                      <TextInput
                        style={styles.input}
                        placeholder="Paste peer's 32-char code"
                        placeholderTextColor="#888"
                        autoCapitalize="none"
                        autoCorrect={false}
                        value={peerToken}
                        onChangeText={setPeerToken}
                      />
                    </View>
                  </>
                )}

                {/* Location Picker (Shared by Native BLE & Web Simulator) */}
                <View style={styles.section}>
                  <Text style={styles.label}>Where are you meeting?</Text>
                  <Pressable
                    accessibilityRole="button"
                    style={[styles.gpsBtn, locating && styles.disabled]}
                    onPress={handleDetectLocation}
                    disabled={locating}>
                    {locating ? (
                      <ActivityIndicator size="small" color="#2563eb" />
                    ) : (
                      <Text style={styles.gpsBtnText}>
                        📍 Use Current Location / Nearby Places
                      </Text>
                    )}
                  </Pressable>

                  {places.length > 0 && (
                    <View style={styles.placesBox}>
                      {places.map((p) => {
                        const active = selectedPlaceId === p.id;
                        return (
                          <Pressable
                            key={p.id}
                            accessibilityRole="button"
                            style={[
                              styles.placeRow,
                              active && styles.placeRowActive,
                            ]}
                            onPress={() => handleSelectPlace(p)}>
                            <Text style={styles.placeName}>
                              {p.isCurrentLocation ? '📍 ' : ''}
                              {p.name}
                            </Text>
                            <Text style={styles.placeSub}>{p.subtitle}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}

                  <TextInput
                    style={styles.input}
                    placeholder="Where are you meeting? (required, e.g. Burger King, Stockholm Centralstation)"
                    placeholderTextColor="#888"
                    value={metLocation}
                    onChangeText={(txt) => {
                      setMetLocation(txt);
                      setSelectedPlaceId(null);
                    }}
                  />

                  <Pressable
                    accessibilityRole="button"
                    style={[
                      styles.primaryBtn,
                      (busy || !peerToken.trim() || !metLocation.trim()) &&
                        styles.disabled,
                    ]}
                    onPress={handleConnect}
                    disabled={busy || !peerToken.trim() || !metLocation.trim()}>
                    {busy ? (
                      <ActivityIndicator color="#fff" />
                    ) : (
                      <Text style={styles.primaryBtnText}>
                        Complete In-Person Handshake
                      </Text>
                    )}
                  </Pressable>
                </View>

                {error ? <Text style={styles.error}>{error}</Text> : null}
              </>
            )}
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
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '88%',
  },
  content: {
    padding: 20,
    gap: 14,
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
  desc: {
    fontSize: 13,
    color: '#64748b',
    lineHeight: 18,
    flex: 1,
  },
  bleStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'transparent',
  },
  emptyBleBox: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    padding: 14,
  },
  emptyBleText: {
    fontSize: 13,
    color: '#64748b',
    textAlign: 'center',
    lineHeight: 18,
  },
  section: {
    gap: 8,
    backgroundColor: 'transparent',
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0f172a',
  },
  tokenBox: {
    backgroundColor: '#f1f5f9',
    padding: 12,
    borderRadius: 10,
    gap: 4,
  },
  tokenText: {
    fontFamily: 'SpaceMono',
    fontSize: 13,
    color: '#0f172a',
  },
  expiryText: {
    fontSize: 11,
    color: '#64748b',
  },
  input: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#f8fafc',
  },
  gpsBtn: {
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#93c5fd',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  gpsBtnText: {
    color: '#1d4ed8',
    fontSize: 13,
    fontWeight: '600',
  },
  placesBox: {
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#f8fafc',
  },
  placeRow: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e2e8f0',
    gap: 2,
  },
  placeRowActive: {
    backgroundColor: '#dbeafe',
  },
  placeName: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0f172a',
  },
  placeSub: {
    fontSize: 11,
    color: '#64748b',
  },
  primaryBtn: {
    backgroundColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryBtnText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: '#2563eb',
    fontSize: 14,
    fontWeight: '600',
  },
  disabled: { opacity: 0.6 },
  error: {
    fontSize: 13,
    color: '#dc2626',
    textAlign: 'center',
  },
  overlapCard: {
    backgroundColor: '#f0fdf4',
    borderWidth: 1,
    borderColor: '#86efac',
    borderRadius: 14,
    padding: 16,
    gap: 10,
  },
  mergeBanner: {
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#93c5fd',
    borderRadius: 10,
    padding: 10,
    gap: 2,
  },
  mergeTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1d4ed8',
    textTransform: 'uppercase',
  },
  mergeSub: {
    fontSize: 13,
    fontWeight: '600',
    color: '#1e3a8a',
  },
  overlapBadge: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803d',
    textTransform: 'uppercase',
  },
  overlapTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0f172a',
  },
  overlapMeta: {
    fontSize: 13,
    color: '#475569',
  },
  overlapHeading: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0f172a',
    marginTop: 4,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    backgroundColor: 'transparent',
  },
  chip: {
    backgroundColor: '#dcfce7',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#166534',
  },
});
