import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;
let clientSignature = '';
let seedPromise: Promise<void> | null = null;

export const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');

export function ensureUploadsDir(): string {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  return UPLOADS_DIR;
}

function cleanEnvValue(raw?: string): string {
  if (!raw) return '';
  return raw.trim().replace(/^['"]|['"]$/g, '').trim();
}

function normalizeHttpUrl(raw?: string): string | null {
  let val = cleanEnvValue(raw);
  if (!val) return null;
  if (/^[a-z0-9.-]+\.supabase\.(co|in|net)$/i.test(val)) {
    val = `https://${val}`;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return val;
    }
    return null;
  } catch {
    return null;
  }
}

function readLocalEnvFallback(): Record<string, string> {
  try {
    const localEnvPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(localEnvPath)) {
      return dotenv.parse(fs.readFileSync(localEnvPath));
    }
  } catch {
    // ignore local .env read errors in serverless environments
  }
  return {};
}

export function getSupabase(): SupabaseClient {
  const localEnv = readLocalEnvFallback();

  const url =
    normalizeHttpUrl(process.env.SUPABASE_URL) ||
    normalizeHttpUrl(process.env.VITE_SUPABASE_URL) ||
    normalizeHttpUrl(localEnv.SUPABASE_URL) ||
    normalizeHttpUrl(localEnv.VITE_SUPABASE_URL);

  const key =
    cleanEnvValue(process.env.SUPABASE_SECRET_KEY) ||
    cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY) ||
    cleanEnvValue(localEnv.SUPABASE_SECRET_KEY) ||
    cleanEnvValue(localEnv.SUPABASE_SERVICE_ROLE_KEY);

  if (!url || !key) {
    throw new Error('A valid SUPABASE_URL (https://...) and SUPABASE_SECRET_KEY are required.');
  }

  const nextSignature = `${url}::${key}`;
  if (client && clientSignature === nextSignature) {
    return client;
  }

  clientSignature = nextSignature;
  seedPromise = null;
  client = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return client;
}

export async function ensureSupabaseSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeed().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function runSeed(): Promise<void> {
  const sb = getSupabase();

  const { data: settingsRow, error: settingsErr } = await sb
    .from('restaurant_settings')
    .select('id')
    .eq('id', 1)
    .maybeSingle();
  if (settingsErr) throw new Error(settingsErr.message);

  if (!settingsRow) {
    const { error } = await sb.from('restaurant_settings').insert({
      id: 1,
      name: 'Kaveri Kitchen & Spice',
      tamil_name: 'காவேரி சமையல்',
      logo_url: '',
      address: '42 Cathedral Road, Gopalapuram, Chennai 600086',
      phone: '+91 44 2811 4920',
      email: 'concierge@kaverikitchen.in',
      currency: 'INR',
      tax_percent: 5.0,
      service_charge_percent: 2.5,
      upi_id: 'kaverikitchen@okicici',
      upi_qr_url: '',
      invoice_footer:
        'Vanakkam! Thank you for dining at Kaveri Kitchen. All prices include freshly ground spices.',
      default_language: 'en',
      available_languages: 'en,ta',
      opening_hours: '11:00 AM – 11:00 PM',
    });
    if (error) throw new Error(error.message);
  }

  const { count: tableCount, error: tableCountErr } = await sb
    .from('tables')
    .select('id', { count: 'exact', head: true });
  if (tableCountErr) throw new Error(tableCountErr.message);

  if ((tableCount ?? 0) === 0) {
    const defaultTables = [
      { name: 'Table 1', table_code: 'TBL001', capacity: 4 },
      { name: 'Table 2', table_code: 'TBL002', capacity: 4 },
      { name: 'Table 3', table_code: 'TBL003', capacity: 2 },
      { name: 'Table 4', table_code: 'TBL004', capacity: 6 },
      { name: 'Table 5', table_code: 'TBL005', capacity: 4 },
    ];
    const { error } = await sb.from('tables').insert(
      defaultTables.map((t) => ({
        name: t.name,
        table_code: t.table_code,
        capacity: t.capacity,
        qr_token: crypto.randomBytes(20).toString('hex'),
        is_active: 1,
        is_archived: 0,
      }))
    );
    if (error) throw new Error(error.message);
  }

  const { count: catCount, error: catCountErr } = await sb
    .from('categories')
    .select('id', { count: 'exact', head: true });
  if (catCountErr) throw new Error(catCountErr.message);

  if ((catCount ?? 0) === 0) {
    const { data: cats, error: catInsertErr } = await sb
      .from('categories')
      .insert([
        {
          name_en: 'Dum Biriyani & Rice',
          name_ta: 'தம் பிரியாணி & சாதம்',
          image_url: '/src/assets/images/dish_chicken_biriyani_1796382333457.jpg',
          display_order: 1,
          is_active: 1,
        },
        {
          name_en: 'Chettinad Starters',
          name_ta: 'செட்டிநாடு ஸ்டார்ட்டர்ஸ்',
          image_url: '/src/assets/images/dish_chicken_65_1796382333526.jpg',
          display_order: 2,
          is_active: 1,
        },
        {
          name_en: 'Tiffin & Dosa',
          name_ta: 'டிபன் & தோசை',
          image_url: '/src/assets/images/dish_ghee_dosa_1796382335407.jpg',
          display_order: 3,
          is_active: 1,
        },
        {
          name_en: 'Slow Roasts & Curries',
          name_ta: 'வறுவல் & குழம்பு',
          image_url: '/src/assets/images/dish_mutton_sukka_1796382334854.jpg',
          display_order: 4,
          is_active: 1,
        },
        {
          name_en: 'Coolers & Filter Coffee',
          name_ta: 'பானங்கள் & காபி',
          image_url: '/src/assets/images/dish_lime_cooler_1796382335722.jpg',
          display_order: 5,
          is_active: 1,
        },
      ])
      .select('id, name_en');
    if (catInsertErr || !cats) throw new Error(catInsertErr?.message || 'Failed to seed categories');

    const catMap = new Map<string, number>();
    for (const c of cats) {
      catMap.set(c.name_en, Number(c.id));
    }

    const { error: itemErr } = await sb.from('menu_items').insert([
      {
        category_id: catMap.get('Dum Biriyani & Rice')!,
        name_en: 'Chicken Dum Biriyani',
        name_ta: 'சிக்கன் தம் பிரியாணி',
        description_en:
          'Fragrant Seeraga Samba rice slow-cooked over wood embers with spiced country chicken, served with onion raita and boiled egg.',
        description_ta:
          'சீரக சம்பா அரிசியில் நறுமண மசாலா மற்றும் நாட்டுக்கோழியுடன் மெதுவாக சமைக்கப்பட்ட தம் பிரியாணி.',
        price: 340,
        image_url: '/src/assets/images/dish_chicken_biriyani_1796382333457.jpg',
        is_available: 1,
        is_popular: 1,
        is_recommended: 1,
        prep_duration_mins: 20,
        is_active: 1,
      },
      {
        category_id: catMap.get('Dum Biriyani & Rice')!,
        name_en: 'Mutton Seeraga Biriyani',
        name_ta: 'மட்டன் சீரக பிரியாணி',
        description_en:
          'Tender Nilgiri lamb cubes layered with aged Seeraga Samba rice, saffron ghee, and roasted cashews.',
        description_ta: 'இளந்தீயில் சமைக்கப்பட்ட மட்டன் மற்றும் சீரக சம்பா அரிசி பிரியாணி.',
        price: 440,
        image_url: '/src/assets/images/dish_chicken_biriyani_1796382333457.jpg',
        is_available: 1,
        is_popular: 0,
        is_recommended: 1,
        prep_duration_mins: 25,
        is_active: 1,
      },
      {
        category_id: catMap.get('Chettinad Starters')!,
        name_en: 'Chicken 65',
        name_ta: 'சிக்கன் 65',
        description_en:
          'Crisp boneless chicken marinated in Kashmiri chili, ginger-garlic, and curry leaves, tossed with green chilies and shallots.',
        description_ta:
          'கறிவேப்பிலை, இஞ்சி பூண்டு மற்றும் மிளகாய் மசாலாவில் பொரித்த மொறுமொறுப்பான சிக்கன் 65.',
        price: 260,
        image_url: '/src/assets/images/dish_chicken_65_1796382333526.jpg',
        is_available: 1,
        is_popular: 1,
        is_recommended: 1,
        prep_duration_mins: 15,
        is_active: 1,
      },
      {
        category_id: catMap.get('Chettinad Starters')!,
        name_en: 'Paneer Pepper Fry',
        name_ta: 'பன்னீர் மிளகு வறுவல்',
        description_en:
          'Artisanal cottage cheese seared with freshly cracked Tellicherry black pepper, bell peppers, and fennel.',
        description_ta: 'கருமிளகு மற்றும் பெருஞ்சீரகத்துடன் வறுத்த மென்மையான பன்னீர்.',
        price: 230,
        image_url: '/src/assets/images/dish_chicken_65_1796382333526.jpg',
        is_available: 1,
        is_popular: 0,
        is_recommended: 0,
        prep_duration_mins: 12,
        is_active: 1,
      },
      {
        category_id: catMap.get('Tiffin & Dosa')!,
        name_en: 'Ghee Roast Masala Dosa',
        name_ta: 'நெய் ரோஸ்ட் மசாலா தோசை',
        description_en:
          'Paper-crisp fermented rice-lentil crepe brushed with pure A2 cow ghee, filled with turmeric potato masala and three chutneys.',
        description_ta:
          'சுத்தமான பசு நெய்யில் சுட்ட மொறுமொறுப்பான மசாலா தோசை மற்றும் மூன்று சட்னி வகைகள்.',
        price: 180,
        image_url: '/src/assets/images/dish_ghee_dosa_1796382335407.jpg',
        is_available: 1,
        is_popular: 1,
        is_recommended: 1,
        prep_duration_mins: 10,
        is_active: 1,
      },
      {
        category_id: catMap.get('Tiffin & Dosa')!,
        name_en: 'Podi Uttapam',
        name_ta: 'பொடி ஊத்தப்பம்',
        description_en:
          'Thick golden griddle pancake topped with heirloom Idli Milagai Podi, caramelized shallots, and gingelly oil.',
        description_ta: 'இட்லி மிளகாய் பொடி மற்றும் சின்ன வெங்காயம் தூவிய மென்மையான ஊத்தப்பம்.',
        price: 165,
        image_url: '/src/assets/images/dish_ghee_dosa_1796382335407.jpg',
        is_available: 1,
        is_popular: 0,
        is_recommended: 0,
        prep_duration_mins: 10,
        is_active: 1,
      },
      {
        category_id: catMap.get('Slow Roasts & Curries')!,
        name_en: 'Chettinad Mutton Chukka',
        name_ta: 'செட்டிநாடு மட்டன் சுக்கா',
        description_en:
          'Dry-roasted boneless mutton simmered in stone-ground kalpasi, shallots, and black pepper in a cast-iron skillet.',
        description_ta:
          'கல்பாசி, சின்ன வெங்காயம் மற்றும் கருமிளகு சேர்த்து இரும்புச் சட்டியில் வறுத்த மட்டன் சுக்கா.',
        price: 390,
        image_url: '/src/assets/images/dish_mutton_sukka_1796382334854.jpg',
        is_available: 1,
        is_popular: 1,
        is_recommended: 1,
        prep_duration_mins: 18,
        is_active: 1,
      },
      {
        category_id: catMap.get('Slow Roasts & Curries')!,
        name_en: 'Malabar Prawn Roast',
        name_ta: 'மலபார் இறால் வறுவல்',
        description_en:
          'Jumbo tiger prawns caramelized with coconut slivers, curry leaves, and roasted coriander.',
        description_ta: 'தேங்காய் துண்டுகள் மற்றும் கறிவேப்பிலையுடன் வறுத்த பெரிய இறால்.',
        price: 420,
        image_url: '/src/assets/images/dish_mutton_sukka_1796382334854.jpg',
        is_available: 1,
        is_popular: 0,
        is_recommended: 1,
        prep_duration_mins: 16,
        is_active: 1,
      },
      {
        category_id: catMap.get('Coolers & Filter Coffee')!,
        name_en: 'Fresh Lime & Mint Cooler',
        name_ta: 'எலுமிச்சை புதினா கூலர்',
        description_en:
          'Hand-pressed Nilgiri lime juice muddled with garden mint leaves, Himalayan black salt, and crushed ice.',
        description_ta: 'புதிய எலுமிச்சை சாறு, புதினா இலைகள் மற்றும் ஐஸ் சேர்த்த குளிர்பானம்.',
        price: 95,
        image_url: '/src/assets/images/dish_lime_cooler_1796382335722.jpg',
        is_available: 1,
        is_popular: 1,
        is_recommended: 0,
        prep_duration_mins: 3,
        is_active: 1,
      },
      {
        category_id: catMap.get('Coolers & Filter Coffee')!,
        name_en: 'Kumbakonam Degree Coffee',
        name_ta: 'கும்பகோணம் டிகிரி காபி',
        description_en:
          'Traditional brass-davara decoction coffee brewed from Chikmagalur Arabica beans and frothed farm milk.',
        description_ta: 'பித்தளை டவரா தம்ளரில் சுடச்சுட கும்பகோணம் டிகிரி பில்டர் காபி.',
        price: 75,
        image_url: '/src/assets/images/dish_lime_cooler_1796382335722.jpg',
        is_available: 1,
        is_popular: 0,
        is_recommended: 1,
        prep_duration_mins: 4,
        is_active: 1,
      },
    ]);
    if (itemErr) throw new Error(itemErr.message);
  }
}
