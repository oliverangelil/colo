import { supabase } from '@/lib/supabase';
import type { SharedOverlaps } from '@/types/colo';

export type EphemeralToken = {
  token: string;
  expires_at: string;
};

export type SubgraphMergeInfo = {
  merged: boolean;
  size_before: number;
  size_after: number;
};

export type HandshakeResult = {
  connected_user_id: string;
  already_connected: boolean;
  peer_name: string;
  met_location: string;
  subgraph_merge?: SubgraphMergeInfo;
  overlaps: SharedOverlaps;
};

export async function createEphemeralToken(): Promise<EphemeralToken> {
  const { data, error } = await supabase.rpc('create_ble_token');
  if (error) {
    throw new Error(error.message);
  }
  return data as EphemeralToken;
}

export async function completeHandshakeWithToken(
  peerToken: string,
  metLocation: string,
  metLat?: number | null,
  metLng?: number | null
): Promise<HandshakeResult> {
  const cleaned = peerToken.trim();
  const cleanedLocation = metLocation.trim();
  if (!cleaned) {
    throw new Error('Please enter a proximity code.');
  }
  if (!cleanedLocation) {
    throw new Error('Please enter where you are meeting.');
  }
  const { data, error } = await supabase.rpc('complete_ble_handshake', {
    p_peer_token: cleaned,
    p_met_location: cleanedLocation,
    p_met_lat: metLat ?? null,
    p_met_lng: metLng ?? null,
  });
  if (error) {
    throw new Error(error.message);
  }
  return data as HandshakeResult;
}
