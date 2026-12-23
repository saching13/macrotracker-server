/**
 * A picture for a food, from its name: the phone's own emoji, so there are no
 * image files. Port of the app's `lib/core/foods/food_emoji.dart`.
 */

/** Words and their emoji, most specific first: the first match wins, so "peanut butter" beats "butter". */
const TABLE: readonly (readonly [words: readonly string[], emoji: string])[] = [
  // Before "egg" and "bar", which start the same. The Flutter app gives them an egg and a chocolate bar.
  [['eggplant'], '🍆'],
  [['barley'], '🌾'],
  // Dishes and specific foods first.
  [['sweet potato', 'yam'], '🍠'],
  [['peanut butter', 'pbfit', 'pb2'], '🥜'],
  [['ice cream', 'gelato', 'kulfi'], '🍨'],
  [['protein shake', 'protein powder', 'whey', 'shake', 'smoothie'], '🥤'],
  [['protein bar', 'granola bar', 'energy bar', 'bar'], '🍫'],
  [['french fries', 'fries', 'chips', 'crisps'], '🍟'],
  [['hot dog'], '🌭'],
  [['burger', 'hamburger'], '🍔'],
  [['pizza'], '🍕'],
  [['sandwich', 'sub', 'wrap', 'burrito', 'taco', 'quesadilla'], '🌯'],
  [['sushi', 'maki', 'nigiri'], '🍣'],
  [['ramen', 'noodle', 'pho', 'udon', 'soba', 'maggi'], '🍜'],
  [['spaghetti', 'pasta', 'macaroni', 'penne', 'lasagna', 'lasagne'], '🍝'],
  [['salad', 'kale', 'lettuce', 'spinach', 'greens', 'arugula'], '🥗'],
  [['soup', 'stew', 'dal', 'daal', 'dhal', 'sambar', 'rasam'], '🍲'],
  [['curry', 'masala', 'korma', 'tikka', 'paneer', 'bhurji', 'burji'], '🍛'],
  [['biryani', 'pulao', 'fried rice', 'rice', 'khichdi'], '🍚'],
  [['chapati', 'roti', 'paratha', 'naan', 'tortilla', 'atta'], '🫓'],
  [['dosa', 'idli', 'uttapam', 'pancake', 'crepe', 'waffle'], '🥞'],
  [['bread', 'toast', 'bagel', 'bun', 'baguette'], '🍞'],
  [['croissant', 'pastry', 'danish'], '🥐'],
  [['cookie', 'biscuit'], '🍪'],
  [['cake', 'muffin', 'cupcake', 'brownie'], '🍰'],
  [['donut', 'doughnut'], '🍩'],
  [['chocolate', 'cocoa'], '🍫'],
  [['candy', 'sweet', 'laddu', 'barfi', 'halwa', 'jalebi'], '🍬'],
  [['sugar', 'honey', 'syrup', 'jaggery'], '🍯'],
  [['oat', 'oatmeal', 'porridge', 'muesli', 'granola', 'cereal'], '🥣'],
  [['yogurt', 'yoghurt', 'curd', 'dahi', 'skyr', 'kefir', 'lassi'], '🥛'],
  [['milk', 'latte', 'cappuccino'], '🥛'],
  [['coffee', 'espresso', 'americano'], '☕'],
  [['tea', 'chai', 'matcha'], '🍵'],
  [['juice'], '🧃'],
  [['soda', 'cola', 'pepsi', 'sprite', 'lemonade'], '🥤'],
  [['beer', 'lager', 'ale'], '🍺'],
  [['wine'], '🍷'],
  [['water'], '💧'],
  [['cottage cheese', 'cheese', 'cheddar', 'mozzarella', 'feta'], '🧀'],
  [['butter', 'ghee'], '🧈'],
  [['egg', 'omelet', 'omelette'], '🥚'],
  // Proteins.
  [['chicken', 'turkey', 'wing', 'drumstick'], '🍗'],
  [['bacon'], '🥓'],
  [['beef', 'steak', 'lamb', 'mutton', 'pork', 'ham', 'meat', 'sausage'], '🥩'],
  [['shrimp', 'prawn'], '🍤'],
  [['salmon', 'tuna', 'fish', 'cod', 'tilapia', 'sardine'], '🐟'],
  [['tofu', 'tempeh', 'soy', 'edamame', 'seitan'], '🫘'],
  [['bean', 'chickpea', 'chana', 'rajma', 'lentil', 'besan'], '🫘'],
  [['peanut', 'almond', 'cashew', 'walnut', 'pistachio', 'nut'], '🥜'],
  // Fruit and vegetables.
  [['apple'], '🍎'],
  [['banana'], '🍌'],
  [['orange', 'mandarin', 'clementine'], '🍊'],
  [['lemon', 'lime'], '🍋'],
  [['grape', 'raisin'], '🍇'],
  [['strawberr'], '🍓'],
  [['blueberr', 'blackberr', 'berry', 'berries'], '🫐'],
  [['watermelon'], '🍉'],
  [['melon'], '🍈'],
  [['mango'], '🥭'],
  [['pineapple'], '🍍'],
  [['peach', 'apricot'], '🍑'],
  [['pear'], '🍐'],
  [['cherr'], '🍒'],
  [['kiwi'], '🥝'],
  [['coconut'], '🥥'],
  [['avocado', 'guacamole'], '🥑'],
  [['tomato'], '🍅'],
  [['potato', 'aloo'], '🥔'],
  [['carrot'], '🥕'],
  [['corn', 'maize'], '🌽'],
  [['broccoli', 'cauliflower', 'gobi'], '🥦'],
  [['cucumber', 'pickle'], '🥒'],
  [['pepper', 'capsicum', 'chilli', 'chili', 'jalapeno'], '🌶️'],
  [['mushroom'], '🍄'],
  [['onion', 'garlic'], '🧅'],
  [['pea', 'okra', 'bhindi', 'vegetable', 'veg'], '🫛'],
  [['olive', 'oil'], '🫒'],
];

/** An emoji for a food or recipe called `name`; null when nothing matches. */
export function foodEmoji(name: string): string | null {
  const n = ` ${name.toLowerCase()} `;
  // Only the start of a word counts, so "pea" finds "peas" but not "spear".
  const has = (word: string) => n.includes(` ${word}`) || n.includes(`-${word}`) || n.includes(`(${word}`);
  return TABLE.find(([words]) => words.some(has))?.[1] ?? null;
}

/** `foodEmoji`, or a plate when nothing matches. */
export const foodEmojiOrPlate = (name: string) => foodEmoji(name) ?? '🍽️';
