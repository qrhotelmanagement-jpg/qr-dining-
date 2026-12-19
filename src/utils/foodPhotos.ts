import chennaiFilterCoffee from '../assets/images/chennai_filter_coffee_1797676308643.jpg';
import chennaiFishFry from '../assets/images/chennai_fish_fry_1797676307879.jpg';
import chennaiIdliVada from '../assets/images/chennai_idli_vada_1797676307125.jpg';
import chennaiJigarthanda from '../assets/images/chennai_jigarthanda_1797676308886.jpg';
import chennaiKothuParotta from '../assets/images/chennai_kothu_parotta_1797676307277.jpg';
import chennaiVenPongal from '../assets/images/chennai_ven_pongal_1797676307383.jpg';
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
  { id: 'idli_vada', label: 'Idli & Medu Vada', url: chennaiIdliVada },
  { id: 'ghee_dosa', label: 'Chennai Ghee Dosa', url: dishGheeDosa },
  { id: 'ven_pongal', label: 'Ven Pongal', url: chennaiVenPongal },
  { id: 'kothu_parotta', label: 'Kothu Parotta', url: chennaiKothuParotta },
  { id: 'parotta_curry', label: 'Parotta & Salna', url: foodParottaCurry },
  { id: 'chicken_65', label: 'Madras Chicken 65', url: dishChicken65 },
  { id: 'mutton_sukka', label: 'Chettinad Mutton Sukka', url: dishMuttonSukka },
  { id: 'fish_fry', label: 'Marina Fish Fry', url: chennaiFishFry },
  { id: 'paneer', label: 'Paneer Pepper Roast', url: foodPaneerStarter },
  { id: 'tandoori', label: 'Tandoori / Kebab', url: foodTandooriKebab },
  { id: 'chicken_biryani', label: 'Chicken Biryani', url: dishChickenBiriyani },
  { id: 'mutton_biryani', label: 'Mutton Biryani', url: foodMuttonBiryani },
  { id: 'prawn_biryani', label: 'Prawn Biryani', url: foodPrawnBiryani },
  { id: 'filter_coffee', label: 'Madras Filter Coffee', url: chennaiFilterCoffee },
  { id: 'jigarthanda', label: 'Jigarthanda / Rose Milk', url: chennaiJigarthanda },
  { id: 'cooler', label: 'Lime Mint Cooler', url: dishLimeCooler },
  { id: 'dessert', label: 'Gulab Jamun / Sweet', url: foodGulabDessert },
];

export function matchFoodPhoto(dishName?: string, categoryName?: string): string {
  const text = `${dishName || ''} ${categoryName || ''}`.toLowerCase();

  if (/(jigarthanda|rose milk|falooda|ஜிகர்தண்டா|ரோஸ் மில்க்)/.test(text)) {
    return chennaiJigarthanda;
  }
  if (/(filter coffee|degree coffee|kaapi|coffee|காபி)/.test(text)) {
    return chennaiFilterCoffee;
  }
  if (/(kothu|கொத்து)/.test(text)) {
    return chennaiKothuParotta;
  }
  if (/(idli|medu vada|vada|இட்லி|வடை)/.test(text)) {
    return chennaiIdliVada;
  }
  if (/(pongal|பொங்கல்)/.test(text)) {
    return chennaiVenPongal;
  }
  if (/(fish|nethili|vanjaram|seer|meen|மீன்)/.test(text)) {
    return chennaiFishFry;
  }
  if (/(prawn|shrimp|crab|lobster|squid|இறால்|நண்டு)/.test(text)) {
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
  if (/(dosa|dosai|uttapam|poori|appam|tiffin|தோசை)/.test(text)) {
    return dishGheeDosa;
  }
  if (/(parotta|paratha|naan|roti|chapati|curry|gravy|masala|korma|kulambu|salna|குழம்பு|பரோட்டா)/.test(text)) {
    return foodParottaCurry;
  }
  if (/(gulab|jamun|halwa|payasam|kheer|sweet|dessert|ice cream|brownie|cake|இனிப்பு)/.test(text)) {
    return foodGulabDessert;
  }
  if (/(juice|lime|lemon|mint|mojito|soda|lassi|milkshake|tea|chai|cooler|drink|பானம்)/.test(text)) {
    return dishLimeCooler;
  }
  if (/(chicken|egg|சிக்கன்)/.test(text)) {
    return dishChickenBiriyani;
  }

  return dishChickenBiriyani;
}
