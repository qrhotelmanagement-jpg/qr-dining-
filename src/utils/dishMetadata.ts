import type { MenuItem } from '../types';

export type DietType = 'veg' | 'non-veg';

export interface AllergenTag {
  id: string;
  en: string;
  ta: string;
}

export interface DishDietaryInfo {
  diet: DietType;
  isSpicy: boolean;
  allergens: AllergenTag[];
}

const NON_VEG_PATTERN =
  /(chicken|mutton|lamb|goat|beef|pork|fish|prawn|shrimp|crab|lobster|squid|seafood|keema|egg|omelette|biryani.*egg|kozhi|kari|meen|iraal|muttai|கோழி|மட்டன்|இறால்|மீன்|முட்டை|நண்டு)/i;

const VEG_OVERRIDE_PATTERN =
  /\b(veg|vegetarian|paneer|mushroom|gobi|aloo|dal|chana|idli|dosa|uttapam|pongal|vada|poori|cooler|coffee|tea|lime|jamun|jigarthanda|rose milk)\b/i;

const SPICY_PATTERN =
  /(65|chilli|chili|pepper|chukka|sukka|varuval|chettinad|masala|roast|spicy|milagai|podi|kara|tandoori|tikka|kadai|vindaloo|மிளகு|காரம்|வறுவல்|மசாலா|மிளகாய்|செட்டிநாடு)/i;

const ALLERGEN_RULES: { id: string; en: string; ta: string; pattern: RegExp }[] = [
  {
    id: 'dairy',
    en: 'Dairy',
    ta: 'பால் / நெய்',
    pattern: /(ghee|butter|paneer|curd|raita|yogurt|milk|cream|cheese|malai|lassi|coffee|jamun|jigarthanda|rabri|basundi|நெய்|பால்|பன்னீர்|தயிர்)/i,
  },
  {
    id: 'nuts',
    en: 'Nuts',
    ta: 'முந்திரி / பருப்பு',
    pattern: /(cashew|almond|pistachio|peanut|walnut|korma|kurma|jigarthanda|முந்திரி|பாதாம்)/i,
  },
  {
    id: 'shellfish',
    en: 'Shellfish',
    ta: 'கடல் உணவு',
    pattern: /(prawn|shrimp|crab|lobster|squid|இறால்|நண்டு)/i,
  },
  {
    id: 'fish',
    en: 'Fish',
    ta: 'மீன்',
    pattern: /(fish|nethili|vanjaram|seer|meen|மீன்|நெத்திலி)/i,
  },
  {
    id: 'gluten',
    en: 'Gluten',
    ta: 'கோதுமை',
    pattern: /(parotta|paratha|naan|roti|chapati|poori|wheat|bread|bun|noodle|பரோட்டா|சப்பாத்தி|நான்)/i,
  },
  {
    id: 'egg',
    en: 'Egg',
    ta: 'முட்டை',
    pattern: /(egg|boiled egg|omelette|kothu|dum biriyani|dum biryani|முட்டை)/i,
  },
];

export function getDishDietaryInfo(
  item: Pick<MenuItem, 'name_en' | 'name_ta' | 'description_en' | 'description_ta'> & {
    is_veg?: number | boolean | null;
    is_spicy?: number | boolean | null;
    allergens?: string | null;
  },
  categoryName?: string
): DishDietaryInfo {
  const combinedText = `${item.name_en || ''} ${item.name_ta || ''} ${item.description_en || ''} ${item.description_ta || ''} ${categoryName || ''}`;

  let diet: DietType = 'veg';
  if (typeof item.is_veg === 'boolean') {
    diet = item.is_veg ? 'veg' : 'non-veg';
  } else if (typeof item.is_veg === 'number') {
    diet = item.is_veg === 1 ? 'veg' : 'non-veg';
  } else if (NON_VEG_PATTERN.test(combinedText)) {
    diet = 'non-veg';
  } else if (VEG_OVERRIDE_PATTERN.test(combinedText)) {
    diet = 'veg';
  }

  let isSpicy = false;
  if (typeof item.is_spicy === 'boolean') {
    isSpicy = item.is_spicy;
  } else if (typeof item.is_spicy === 'number') {
    isSpicy = item.is_spicy === 1;
  } else {
    isSpicy = SPICY_PATTERN.test(combinedText);
  }

  const allergens: AllergenTag[] = [];
  if (item.allergens && item.allergens.trim()) {
    const customTags = item.allergens
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const tag of customTags) {
      allergens.push({ id: tag.toLowerCase(), en: tag, ta: tag });
    }
  } else {
    for (const rule of ALLERGEN_RULES) {
      if (rule.pattern.test(combinedText)) {
        allergens.push({ id: rule.id, en: rule.en, ta: rule.ta });
      }
    }
  }

  return { diet, isSpicy, allergens };
}
