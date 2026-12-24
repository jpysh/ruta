import { T, type Kind, type LibraryTherapy, type Starter, type StarterClass, type StarterDiet, PLAIN_EXAMPLES } from './kind.js';

/**
 * What a small residential spa starts from. The treatments and lengths are ones such spas
 * publish; the rooms, the packages' contents, the prices and the menus are only our
 * example. Links in docs/design/decisions/2026-12-24-spa-lists.md.
 *
 * No doctor sees guests, so there is no Consultation and no consultation room. Anything
 * a guest undresses for starts with the same-gender rule on; the centre switches it off
 * per treatment.
 */
const table = ['massage_table'];
const massage = ['massage_table', 'shower'];

const therapies: LibraryTherapy[] = [
  T('Swedish Massage', 'Oil massage of the whole body with long, flowing strokes.', 75, 1, massage, ['Massage oil'], true),
  T('Deep Tissue Massage', 'Slow, firm massage of the deeper muscles.', 75, 1, massage, ['Massage oil'], true),
  T('Aromatherapy Massage', 'A gentle massage with scented oils.', 75, 1, massage, ['Aromatherapy oil'], true),
  T('Hot Stone Massage', 'Massage with warmed smooth stones.', 105, 1, massage, ['Massage oil', 'Stones'], true),
  T('Lymph Drainage Massage', 'Very light, rhythmic massage.', 60, 1, table, [], true),
  T('Back Massage', 'Massage of the back only.', 30, 1, table, ['Massage oil'], true),
  T('Head Massage', 'Massage of the head, neck and shoulders, seated or lying.', 45, 1, [], ['Massage oil']),
  T('Foot Reflexology', 'Pressure on points of the feet.', 60, 1, [], []),
  T('Body Scrub', 'The body exfoliated, then rinsed.', 60, 1, ['wet_bed', 'shower'], ['Scrub', 'Disposable underwear', 'Towels'], true),
  T('Body Wrap', 'A cream or gel applied to the body, which is then wrapped.', 90, 1, massage, ['Wrap cream', 'Wrap sheets', 'Disposable underwear'], true),
  T('Mud Wrap', 'Warm mud applied to the body, wrapped, then rinsed.', 90, 1, ['wet_bed', 'shower'], ['Mud', 'Wrap sheets', 'Disposable underwear'], true),
  T('Classic Facial', 'Cleansing, exfoliation, a face massage and a mask.', 75, 1, ['facial_bed'], ['Facial products']),
  T('Express Facial', 'A shorter cleanse and mask.', 45, 1, ['facial_bed'], ['Facial products']),
  T('Hydrotherapy Bath', 'Lying in a tub with jets of water, in swimwear.', 30, 1, ['hydrotherapy_tub', 'shower'], ['Bath salts', 'Towels'], true),
  T('Private Yoga', 'A yoga session for one guest.', 75, 1, ['yoga_mats'], []),
  T('Private Meditation', 'Guided breathing and meditation for one guest.', 45, 1, ['yoga_mats'], []),
];

const common = ['Swedish Massage', 'Deep Tissue Massage', 'Aromatherapy Massage', 'Back Massage', 'Foot Reflexology', 'Body Scrub', 'Body Wrap', 'Classic Facial', 'Private Yoga'];

const rooms: Kind['rooms'] = [
  { name: 'Massage Room 1', amenities: massage },
  { name: 'Massage Room 2', amenities: massage },
  { name: 'Wet Room', amenities: ['wet_bed', 'shower'] },
  { name: 'Facial Room', amenities: ['facial_bed'] },
  { name: 'Hydrotherapy Room', amenities: ['hydrotherapy_tub', 'shower'] },
  { name: 'Studio', amenities: ['yoga_mats'] },
];

/** The same meals on a treatment day and a day without one. */
const D = (name: string, description: string, breakfast: string, lunch: string, dinner: string, snacks: string): StarterDiet => ({
  name, description,
  therapy_breakfast: breakfast, therapy_lunch: lunch, therapy_dinner: dinner, therapy_snacks: snacks,
  rest_breakfast: breakfast, rest_lunch: lunch, rest_dinner: dinner, rest_snacks: snacks,
});
const BALANCED = 'Balanced menu';
const diets: StarterDiet[] = [
  { ...D(BALANCED, 'The everyday menu.', 'Fruit, yoghurt and granola; eggs on request', 'Salad; grilled fish or chicken, or pulses; vegetables; rice or bread', 'Soup; a light main course with vegetables', 'Fruit and nuts'), purpose: 'everyday' },
  D('Vegetarian menu', 'No meat or fish.', 'Fruit, yoghurt and granola', 'Salad; pulses or tofu; vegetables; rice or bread', 'Soup; a vegetable main course', 'Fruit and nuts'),
];

const packages: Kind['packages'] = [['Spa stay 3 days', 3, 30_000], ['Spa stay 4 days', 4, 40_000], ['Spa stay 7 days', 7, 65_000]];

const starters: Starter[] = [
  { name: 'Rest and relax', days: 3, diet: BALANCED, lines: [['Swedish Massage', 2], ['Classic Facial', 1], ['Foot Reflexology', 1]] },
  { name: 'Rest and relax', days: 4, diet: BALANCED, lines: [['Swedish Massage', 2], ['Body Scrub', 1], ['Classic Facial', 1], ['Foot Reflexology', 2]] },
  { name: 'Spa week', days: 7, diet: BALANCED, lines: [['Swedish Massage', 3], ['Deep Tissue Massage', 2], ['Body Scrub', 1], ['Body Wrap', 2], ['Classic Facial', 2], ['Private Yoga', 3]] },
];

const classes: StarterClass[] = [
  { name: 'Morning walk', start: '06:30', end: '07:15', optional: true },
  { name: 'Breakfast', start: '07:30', end: '08:30' },
  { name: 'Yoga class', start: '10:00', end: '11:00', optional: true },
  { name: 'Lunch', start: '13:00', end: '14:00' },
  { name: 'Pilates', start: '15:00', end: '16:00', optional: true },
  { name: 'Meditation', start: '17:15', end: '18:00', optional: true },
  { name: 'Dinner', start: '19:00', end: '20:00' },
];

export const spa: Kind = { label: 'Spa', therapies, common, rooms, diets, packages, starters, classes, purification: false, facts: { own_treatments: true, doctor_sees_guests: false, morning_check: false }, words: { word_patient: 'Guest', word_therapist: 'Therapist', word_leaving: 'Departure' },
  examples: { ...PLAIN_EXAMPLES, therapy: 'Swedish Massage', centre: 'Green Valley Spa', qualification: 'Diploma in spa therapy' } };
