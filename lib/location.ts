import * as Location from 'expo-location';
import { Platform } from 'react-native';

export type NearbyPlace = {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lng: number;
  distanceMeters?: number;
  isCurrentLocation?: boolean;
};

function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

async function reverseGeocodeOSM(lat: number, lng: number): Promise<string> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
      { headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    const json = await res.json();
    const addr = json?.address ?? {};
    const road = addr.road || addr.pedestrian || addr.neighbourhood || '';
    const city = addr.city || addr.town || addr.village || addr.suburb || '';
    const parts = [road, city].filter(Boolean);
    return parts.length > 0
      ? parts.join(', ')
      : json?.display_name?.split(',').slice(0, 2).join(',') ||
          `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  } catch {
    return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  }
}

async function fetchNearbyVenuesOSM(
  lat: number,
  lng: number
): Promise<NearbyPlace[]> {
  try {
    const query = `
[out:json][timeout:8];
(
  node["name"]["amenity"~"cafe|restaurant|bar|pub|fast_food|library|community_centre|coworking_space"](around:350,${lat},${lng});
  node["name"]["leisure"~"park|fitness_centre"](around:350,${lat},${lng});
  node["name"]["railway"~"station|subway_entrance"](around:350,${lat},${lng});
);
out body 25;
`;
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!res.ok) return [];
    const json = await res.json();
    const elements: Array<{
      id: number;
      lat?: number;
      lon?: number;
      tags?: Record<string, string>;
    }> = json?.elements ?? [];

    const seen = new Set<string>();
    const places: NearbyPlace[] = [];

    for (const el of elements) {
      const name = el.tags?.name?.trim();
      if (!name || el.lat == null || el.lon == null) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const category = (
        el.tags?.amenity ||
        el.tags?.leisure ||
        el.tags?.railway ||
        'place'
      ).replace(/_/g, ' ');
      const dist = haversineMeters(lat, lng, el.lat, el.lon);

      places.push({
        id: `osm-${el.id}`,
        name,
        subtitle: `${category} · ${dist}m away`,
        lat: el.lat,
        lng: el.lon,
        distanceMeters: dist,
      });
    }

    places.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));
    return places.slice(0, 12);
  } catch {
    return [];
  }
}

function getWebCoordinates(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(
        new Error(
          'Browser geolocation is not available. Type your meeting place manually.'
        )
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(
            new Error(
              'Location permission is blocked. Click the tune/lock icon next to localhost:8081 in your browser address bar to allow Location (and check macOS System Settings → Privacy & Security → Location Services).'
            )
          );
        } else {
          reject(
            new Error(
              `Could not get GPS position (${err.message}). Type your meeting place manually.`
            )
          );
        }
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
    );
  });
}

/**
 * Requests GPS permission, fetches current coordinates, reverse-geocodes the
 * current location, and queries nearby known venues (WhatsApp-style picker).
 */
export async function getCurrentLocationAndNearbyPlaces(): Promise<{
  current: NearbyPlace;
  nearby: NearbyPlace[];
}> {
  let lat: number;
  let lng: number;

  if (Platform.OS === 'web') {
    const coords = await getWebCoordinates();
    lat = coords.lat;
    lng = coords.lng;
  } else {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      throw new Error(
        'Location permission denied. You can still type your meeting place manually.'
      );
    }

    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    lat = pos.coords.latitude;
    lng = pos.coords.longitude;
  }

  const [addressLabel, nearby] = await Promise.all([
    reverseGeocodeOSM(lat, lng),
    fetchNearbyVenuesOSM(lat, lng),
  ]);

  const current: NearbyPlace = {
    id: 'current-location',
    name: addressLabel,
    subtitle: 'Send your current GPS location',
    lat,
    lng,
    isCurrentLocation: true,
  };

  return { current, nearby };
}
