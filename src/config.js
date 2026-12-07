// Supabase-prosjektet (samme som bookingsystemet). Den publiserbare nøkkelen er ment å være
// offentlig: den sendes uansett til alle nettlesere, og dataene beskyttes av tilgangsreglene
// (row level security) i databasen. VITE_-variablene brukes bare ved lokal utvikling.
const env = import.meta.env || {}
export const SUPABASE_URL = env.VITE_SUPABASE_URL || 'https://bwgvagldfnfsritmmbzh.supabase.co'
export const SUPABASE_KEY = env.VITE_SUPABASE_KEY || 'sb_publishable_s69OuM-3dx3J8xLWpC1NhA_LRRbvW31'
