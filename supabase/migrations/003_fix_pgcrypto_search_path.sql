-- Fix search_path for functions using pgcrypto (installed in `extensions` schema on Supabase).

alter function public.create_ble_token()
  set search_path = public, extensions;

alter function public.get_network_graph()
  set search_path = public, extensions;
