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
    normalizeHttpUrl(localEnv.SUPABASE_URL) ||
    normalizeHttpUrl(localEnv.VITE_SUPABASE_URL) ||
    normalizeHttpUrl(process.env.SUPABASE_URL) ||
    normalizeHttpUrl(process.env.VITE_SUPABASE_URL);

  const key =
    cleanEnvValue(localEnv.SUPABASE_SECRET_KEY) ||
    cleanEnvValue(localEnv.SUPABASE_SERVICE_ROLE_KEY) ||
    cleanEnvValue(process.env.SUPABASE_SECRET_KEY) ||
    cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);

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
          image_url: '/assets/dishes/chicken-dum-biriyani.jpg',
          display_order: 1,
          is_active: 1,
        },
        {
          name_en: 'Chennai Tiffin & Dosa',
          name_ta: 'சென்னை டிபன் & தோசை',
          image_url: '/assets/dishes/chennai-idli-vada.jpg',
          display_order: 2,
          is_active: 1,
        },
        {
          name_en: 'Chettinad & Madras Starters',
          name_ta: 'செட்டிநாடு & மெட்ராஸ் ஸ்டார்ட்டர்ஸ்',
          image_url: '/assets/dishes/chennai-chicken-65.jpg',
          display_order: 3,
          is_active: 1,
        },
        {
          name_en: 'Parotta & Street Specials',
          name_ta: 'பரோட்டா & ஸ்ட்ரீட் ஸ்பெஷல்',
          image_url: '/assets/dishes/chennai-kothu-parotta.jpg',
          display_order: 4,
          is_active: 1,
        },
        {
          name_en: 'Coolers & Filter Coffee',
          name_ta: 'பானங்கள் & பில்டர் காபி',
          image_url: '/assets/dishes/chennai-filter-coffee.jpg',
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
        price: 250,
        image_url: '/assets/dishes/chicken-dum-biriyani.jpg',
        is_available: 1,
        is_popular: 1,
        is_recommended: 1,
        prep_duration_mins: 20,
        is_active: 1,
      },
      {
        category_id: catMap.get('Dum Biriyani & Rice')!,
        name_en: 'Mutton Biryani',
        name_ta: 'மட்டன் பிரியாணி',
        description_en:
          'Tender lamb cuts layered with aged Seeraga Samba rice, saffron ghee, and roasted cashews.',
        description_ta: 'இளந்தீயில் சமைக்கப்பட்ட மட்டன் மற்றும் சீரக சம்பா அரிசி பிரியாணி.',
        price: 350,
        image_url: '/assets/dishes/mutton-biryani.jpg',
        is_available: 1,
        is_popular: 1,
        is_recommended: 1,
        prep_duration_mins: 25,
        is_active: 1,
      },
      {
        category_id: catMap.get('Dum Biriyani & Rice')!,
        name_en: 'Prawn Biryani',
        name_ta: 'இறால் பிரியாணி',
        description_en:
          'Coastal spiced tiger prawns cooked with fragrant Chennai biryani rice, caramelized onions, and mint.',
        description_ta: 'மசாலா இறால் மற்றும் நறுமண சீரக சம்பா அரிசியில் சமைத்த இறால் பிரியாணி.',
        price: 320,
        image_url: '/assets/dishes/prawn-biryani.jpg',
        is_available: 1,
        is_popular: 0,
        is_recommended: 1,
        prep_duration_mins: 22,
        is_active: 1,
      },
    ]);
    if (itemErr) throw new Error(itemErr.message);
  }

  // Ensure Chennai 12-dish menu pack is present when menu still has <= 5 starter dishes
  const { count: menuCount, error: menuCountErr } = await sb
    .from('menu_items')
    .select('id', { count: 'exact', head: true });
  if (!menuCountErr && (menuCount ?? 0) <= 5) {
    await seedChennaiSpecials();
  }
}

interface ChennaiCategoryDef {
  name_en: string;
  name_ta: string;
  image_url: string;
  display_order: number;
}

interface ChennaiDishDef {
  category: string;
  name_en: string;
  name_ta: string;
  description_en: string;
  description_ta: string;
  price: number;
  image_url: string;
  is_popular: number;
  is_recommended: number;
  prep_duration_mins: number;
}

const CHENNAI_CATEGORIES: ChennaiCategoryDef[] = [
  {
    name_en: 'Chennai Tiffin & Dosa',
    name_ta: 'சென்னை டிபன் & தோசை',
    image_url: '/assets/dishes/chennai-idli-vada.jpg',
    display_order: 2,
  },
  {
    name_en: 'Chettinad & Madras Starters',
    name_ta: 'செட்டிநாடு & மெட்ராஸ் ஸ்டார்ட்டர்ஸ்',
    image_url: '/assets/dishes/chennai-chicken-65.jpg',
    display_order: 3,
  },
  {
    name_en: 'Parotta & Street Specials',
    name_ta: 'பரோட்டா & ஸ்ட்ரீட் ஸ்பெஷல்',
    image_url: '/assets/dishes/chennai-kothu-parotta.jpg',
    display_order: 4,
  },
  {
    name_en: 'Coolers & Filter Coffee',
    name_ta: 'பானங்கள் & பில்டர் காபி',
    image_url: '/assets/dishes/chennai-filter-coffee.jpg',
    display_order: 5,
  },
];

const CHENNAI_12_DISHES: ChennaiDishDef[] = [
  {
    category: 'Chennai Tiffin & Dosa',
    name_en: 'Idli & Medu Vada Combo',
    name_ta: 'இட்லி & மெது வடை',
    description_en:
      'Steamed pillowy Mallipoo idlis paired with crisp golden medu vada, hot drumstick sambar, and two fresh chutneys on banana leaf.',
    description_ta: 'மல்லிப்பூ இட்லி மற்றும் மொறுமொறு மெது வடையுடன் சாம்பார், சட்னி வகைகள்.',
    price: 110,
    image_url: '/assets/dishes/chennai-idli-vada.jpg',
    is_popular: 1,
    is_recommended: 1,
    prep_duration_mins: 8,
  },
  {
    category: 'Chennai Tiffin & Dosa',
    name_en: 'Chennai Ghee Roast Dosa',
    name_ta: 'சென்னை நெய் ரோஸ்ட் தோசை',
    description_en:
      'Paper-crisp fermented rice crepe brushed with pure A2 cow ghee, served with potato masala, sambar, and coconut chutney.',
    description_ta: 'சுத்தமான பசு நெய்யில் சுட்ட மொறுமொறு நெய் ரோஸ்ட் தோசை மற்றும் சட்னி.',
    price: 160,
    image_url: '/assets/dishes/chennai-ghee-dosa.jpg',
    is_popular: 1,
    is_recommended: 1,
    prep_duration_mins: 10,
  },
  {
    category: 'Chennai Tiffin & Dosa',
    name_en: 'Ven Pongal with Sambar',
    name_ta: 'வெண் பொங்கல் & சாம்பார்',
    description_en:
      'Comforting rice and moong dal pongal tempered in fragrant ghee, cumin, curry leaves, and roasted cashews with hot brinjal sambar.',
    description_ta: 'நெய், முந்திரி, சீரகம் தாளித்த சுவையான வெண் பொங்கல் மற்றும் கத்திரிக்காய் சாம்பார்.',
    price: 130,
    image_url: '/assets/dishes/chennai-ven-pongal.jpg',
    is_popular: 0,
    is_recommended: 1,
    prep_duration_mins: 8,
  },
  {
    category: 'Chettinad & Madras Starters',
    name_en: 'Madras Chicken 65',
    name_ta: 'மெட்ராஸ் சிக்கன் 65',
    description_en:
      'Classic Buhari-style crisp boneless chicken marinated with Kashmiri chili, ginger-garlic, and fried curry leaves.',
    description_ta: 'கறிவேப்பிலை மற்றும் மசாலாவில் பொரித்த மெட்ராஸ் ஸ்டைல் மொறுமொறு சிக்கன் 65.',
    price: 250,
    image_url: '/assets/dishes/chennai-chicken-65.jpg',
    is_popular: 1,
    is_recommended: 1,
    prep_duration_mins: 15,
  },
  {
    category: 'Chettinad & Madras Starters',
    name_en: 'Chettinad Mutton Sukka',
    name_ta: 'செட்டிநாடு மட்டன் சுக்கா',
    description_en:
      'Slow-roasted boneless mutton tossed with stone-ground kalpasi, small shallots, fennel, and crushed black pepper.',
    description_ta: 'சின்ன வெங்காயம் மற்றும் கருமிளகு சேர்த்து வறுத்த செட்டிநாடு மட்டன் சுக்கா.',
    price: 380,
    image_url: '/assets/dishes/chennai-mutton-sukka.jpg',
    is_popular: 1,
    is_recommended: 1,
    prep_duration_mins: 18,
  },
  {
    category: 'Chettinad & Madras Starters',
    name_en: 'Marina Masala Fish Fry',
    name_ta: 'மெரினா மசாலா மீன் வறுவல்',
    description_en:
      'Beachfront-style tawa-seared fish fillets coated in fiery Madras red chili masala, turmeric, curry leaves, and fresh lime.',
    description_ta: 'மிளகாய் மசாலா மற்றும் கறிவேப்பிலையுடன் தவாவில் பொரித்த மெரினா மீன் வறுவல்.',
    price: 280,
    image_url: '/assets/dishes/chennai-fish-fry.jpg',
    is_popular: 1,
    is_recommended: 0,
    prep_duration_mins: 16,
  },
  {
    category: 'Chettinad & Madras Starters',
    name_en: 'Paneer Pepper Fry',
    name_ta: 'பன்னீர் மிளகு வறுவல்',
    description_en:
      'Soft cottage cheese cubes pan-tossed with freshly cracked black pepper, bell peppers, and aromatic Chettinad spices.',
    description_ta: 'கருமிளகு மற்றும் செட்டிநாடு மசாலாவில் வறுத்த பன்னீர் துண்டுகள்.',
    price: 220,
    image_url: '/assets/dishes/chennai-paneer-roast.jpg',
    is_popular: 0,
    is_recommended: 0,
    prep_duration_mins: 12,
  },
  {
    category: 'Chettinad & Madras Starters',
    name_en: 'Mylapore Tandoori Chicken',
    name_ta: 'மயிலாப்பூர் தந்தூரி சிக்கன்',
    description_en:
      'Char-grilled spiced chicken skewers marinated in curd, Kashmiri chili, and roasted cumin, served with mint chutney.',
    description_ta: 'தயிர் மற்றும் மசாலாவில் ஊறவைத்து தீயில் சுட்ட சுவையான தந்தூரி சிக்கன்.',
    price: 310,
    image_url: '/assets/dishes/chennai-chicken-tikka.jpg',
    is_popular: 0,
    is_recommended: 1,
    prep_duration_mins: 18,
  },
  {
    category: 'Parotta & Street Specials',
    name_en: 'Chennai Chicken Kothu Parotta',
    name_ta: 'சிக்கன் கொத்து பரோட்டா',
    description_en:
      'Flaky Malabar parotta minced on hot iron tawa with shredded chicken, egg, caramelized onions, curry leaves, and spicy salna.',
    description_ta: 'முட்டை, சிக்கன், சின்ன வெங்காயம் மற்றும் சால்னா சேர்த்து கொத்திய பரோட்டா.',
    price: 240,
    image_url: '/assets/dishes/chennai-kothu-parotta.jpg',
    is_popular: 1,
    is_recommended: 1,
    prep_duration_mins: 15,
  },
  {
    category: 'Parotta & Street Specials',
    name_en: 'Madras Salna & Flaky Parotta',
    name_ta: 'மதராஸ் சால்னா & பரோட்டா',
    description_en:
      'Two crisp multi-layered Madurai flaky parottas served with rich slow-simmered Madras chicken salna.',
    description_ta: 'மொறுமொறுப்பான இரண்டு பரோட்டாவுடன் நறுமண மதராஸ் சால்னா குழம்பு.',
    price: 190,
    image_url: '/assets/dishes/chennai-parotta-curry.jpg',
    is_popular: 0,
    is_recommended: 1,
    prep_duration_mins: 14,
  },
  {
    category: 'Coolers & Filter Coffee',
    name_en: 'Madras Degree Filter Coffee',
    name_ta: 'மெட்ராஸ் டிகிரி பில்டர் காபி',
    description_en:
      'Authentic brass-davara decoction coffee brewed with freshly roasted Chikmagalur beans and frothy farm milk.',
    description_ta: 'பித்தளை டவரா தம்ளரில் சுடச்சுட நுரையுடன் கூடிய மெட்ராஸ் பில்டர் காபி.',
    price: 65,
    image_url: '/assets/dishes/chennai-filter-coffee.jpg',
    is_popular: 1,
    is_recommended: 1,
    prep_duration_mins: 4,
  },
  {
    category: 'Coolers & Filter Coffee',
    name_en: 'Chennai Jigarthanda & Rose Milk',
    name_ta: 'சென்னை ஜிகர்தண்டா & ரோஸ் மில்க்',
    description_en:
      'Chilled badam pisin, creamy basundi rabri, and aromatic rose-infused milk topped with roasted pistachios.',
    description_ta: 'பாதாம் பிசின், பாசுந்தி மற்றும் பிஸ்தா தூவிய குளிர்ச்சியான ஜிகர்தண்டா.',
    price: 125,
    image_url: '/assets/dishes/chennai-jigarthanda.jpg',
    is_popular: 1,
    is_recommended: 1,
    prep_duration_mins: 5,
  },
];

export async function seedChennaiSpecials(): Promise<{ addedCount: number; totalCount: number }> {
  const sb = getSupabase();

  const { data: existingCats, error: catFetchErr } = await sb
    .from('categories')
    .select('id, name_en');
  if (catFetchErr) throw new Error(catFetchErr.message);

  const catMap = new Map<string, number>();
  for (const c of existingCats || []) {
    catMap.set(String(c.name_en).trim().toLowerCase(), Number(c.id));
  }

  for (const catDef of CHENNAI_CATEGORIES) {
    const key = catDef.name_en.toLowerCase();
    if (!catMap.has(key)) {
      const { data: insertedCat, error: insertCatErr } = await sb
        .from('categories')
        .insert({
          name_en: catDef.name_en,
          name_ta: catDef.name_ta,
          image_url: catDef.image_url,
          display_order: catDef.display_order,
          is_active: 1,
        })
        .select('id, name_en')
        .single();
      if (insertCatErr) throw new Error(insertCatErr.message);
      catMap.set(key, Number(insertedCat.id));
    }
  }

  const { data: existingItems, error: itemFetchErr } = await sb
    .from('menu_items')
    .select('id, name_en');
  if (itemFetchErr) throw new Error(itemFetchErr.message);

  const existingNames = new Set(
    (existingItems || []).map((i) => String(i.name_en).trim().toLowerCase())
  );

  const toInsert = CHENNAI_12_DISHES.filter(
    (d) => !existingNames.has(d.name_en.trim().toLowerCase())
  ).map((d) => ({
    category_id: catMap.get(d.category.toLowerCase())!,
    name_en: d.name_en,
    name_ta: d.name_ta,
    description_en: d.description_en,
    description_ta: d.description_ta,
    price: d.price,
    image_url: d.image_url,
    is_available: 1,
    is_popular: d.is_popular,
    is_recommended: d.is_recommended,
    prep_duration_mins: d.prep_duration_mins,
    is_active: 1,
  }));

  if (toInsert.length > 0) {
    const { error: insertErr } = await sb.from('menu_items').insert(toInsert);
    if (insertErr) throw new Error(insertErr.message);
  }

  return {
    addedCount: toInsert.length,
    totalCount: (existingItems?.length ?? 0) + toInsert.length,
  };
}
