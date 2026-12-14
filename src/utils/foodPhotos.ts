import dishChicken65 from '../assets/images/dish_chicken_65_1796382333526.jpg';
import dishChickenBiriyani from '../assets/images/dish_chicken_biriyani_1796382333457.jpg';
import dishGheeDosa from '../assets/images/dish_ghee_dosa_1796382335407.jpg';
import dishLimeCooler from '../assets/images/dish_lime_cooler_1796382335722.jpg';
import dishMuttonSukka from '../assets/images/dish_mutton_sukka_1796382334854.jpg';
import foodGulabDessert from '../assets/images/food_gulab_dessert_1797257957345.jpg';
import foodMuttonBiryani from '../assets/images/food_mutton_biryani_1797257955926.jpg';
import foodPaneerStarter from '../assets/images/food_paneer_starter_1797257955981.jpg';
import foodParottaCurry from '../assets/images/food_parotta_curry_1797257957784.jpg';
import foodPrawnBiryani from '../assets/images/food_prawn_biryani_1797257954666.jpg';
import foodTandooriKebab from '../assets/images/food_tandoori_kebab_1797257956973.jpg';
import heroDiningBanner from '../assets/images/hero_kaveri_dining_1796382335787.jpg';

export const HERO_DINING_IMAGE = heroDiningBanner;

export interface FoodPhotoPreset {
  id: string;
  label: string;
  url: string;
}

export const FOOD_PHOTO_PRESETS: FoodPhotoPreset[] = [
  { id: 'chicken_biryani', label: 'Chicken Biryani', url: dishChickenBiriyani },
  { id: 'mutton_biryani', label: 'Mutton Biryani', url: foodMuttonBiryani },
  { id: 'prawn_biryani', label: 'Prawn Biryani', url: foodPrawnBiryani },
  { id: 'chicken_65', label: 'Chicken 65', url: dishChicken65 },
  { id: 'tandoori', label: 'Tandoori / Kebab', url: foodTandooriKebab },
  { id: 'paneer', label: 'Paneer / Veg Fry', url: foodPaneerStarter },
  { id: 'mutton_sukka', label: 'Mutton Chukka / Roast', url: dishMuttonSukka },
  { id: 'parotta_curry', label: 'Parotta & Curry', url: foodParottaCurry },
  { id: 'ghee_dosa', label: 'Dosa / Tiffin', url: dishGheeDosa },
  { id: 'cooler', label: 'Cooler / Coffee', url: dishLimeCooler },
  { id: 'dessert', label: 'Gulab Jamun / Sweet', url: foodGulabDessert },
];

export function matchFoodPhoto(dishName?: string, categoryName?: string): string {
  const text = `${dishName || ''} ${categoryName || ''}`.toLowerCase();

  if (/(prawn|shrimp|fish|crab|seafood|lobster|squid|இறால்|மீன்)/.test(text)) {
    return foodPrawnBiryani;
  }
  if (/(mutton|lamb|goat|keema|மட்டன்)/.test(text) && /(biryani|biriyani|pulao|rice|பிரியாணி)/.test(text)) {
    return foodMuttonBiryani;
  }
  if (/(mutton|lamb|goat|chukka|sukka|varuval|மட்டன்|சுக்கா)/.test(text)) {
    return dishMuttonSukka;
  }
  if (/(biryani|biriyani|pulao|fried rice|jeera|ghee rice|mandi|பிரியாணி|சாதம்)/.test(text)) {
    return dishChickenBiriyani;
  }
  if (/(paneer|gobi|mushroom|baby corn|veg|aloo|dal|chana|பன்னீர்)/.test(text)) {
    return foodPaneerStarter;
  }
  if (/(tandoor|tikka|kebab|kabab|grill|bbq|sheekh|malai)/.test(text)) {
    return foodTandooriKebab;
  }
  if (/(65|chilli|pepper|lollipop|wings|nugget|starter|manchurian|fry|வறுவல்)/.test(text)) {
    return dishChicken65;
  }
  if (/(dosa|dosai|idli|uttapam|vada|pongal|poori|appam|tiffin|தோசை|இட்லி)/.test(text)) {
    return dishGheeDosa;
  }
  if (/(parotta|paratha|naan|roti|chapati|curry|gravy|masala|korma|kulambu|salna|குழம்பு)/.test(text)) {
    return foodParottaCurry;
  }
  if (/(gulab|jamun|halwa|payasam|kheer|sweet|dessert|falooda|ice cream|brownie|cake|இனிப்பு)/.test(text)) {
    return foodGulabDessert;
  }
  if (/(juice|lime|lemon|mint|mojito|soda|lassi|milkshake|coffee|tea|chai|cooler|drink|பானம்|காபி)/.test(text)) {
    return dishLimeCooler;
  }
  if (/(chicken|egg|சிக்கன்)/.test(text)) {
    return dishChickenBiriyani;
  }

  return dishChickenBiriyani;
}
