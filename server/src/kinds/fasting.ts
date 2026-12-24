import { PLAIN_EXAMPLES, T, type Kind, type LibraryTherapy, type Starter, type StarterClass, type StarterDiet } from './kind.js';

/**
 * What a residential, medically supervised fasting centre starts from (#1453). Treatments,
 * lengths and stays are ones such clinics publish; the links and what is only our example are
 * in docs/design/decisions/2026-12-24-fasting.md and 2026-12-24-fasting-lists.md.
 *
 * Nothing here says how long anyone fasts. The doctor dates the fast and the building up on the
 * guest's own diet, and no starter course holds a diet, a colon bath or an enema.
 * A line ending "Example length." has no published time that we found.
 */
const table = ['massage_table'];

const therapies: LibraryTherapy[] = [
  T('Liver Pack', 'A hot, moist pack on the upper abdomen while the guest rests, covered with a dry cloth. Example length.', 30, 1, table, ['Hot water bottle', 'Linen cloth', 'Wool cloth']),
  T('Classic Massage', 'Massage of the back or legs.', 30, 1, table, ['Massage oil'], true),
  T('Full Body Massage', 'Massage of the whole body.', 60, 1, table, ['Massage oil'], true),
  T('Connective Tissue Massage', 'Firm strokes along the skin of the back.', 30, 1, table, [], true),
  T('Abdominal Massage', 'Slow, light massage of the abdomen.', 30, 1, table, ['Massage oil'], true),
  T('Breuss Massage', 'Gentle oil massage along the spine.', 30, 1, table, ['Massage oil'], true),
  T('Foot Reflexology', 'Pressure on points of the feet.', 30, 1, table, []),
  T('Lymph Drainage', 'Very light strokes over the arms, legs or neck.', 30, 1, table, [], true),
  T('Shiatsu', 'Pressure along the body, fully clothed, on a mat.', 45, 1, ['mats'], []),
  T('Cupping Massage', 'Massage with a glass or silicone cup and oil.', 30, 1, table, ['Cups', 'Massage oil'], true),
  T('Osteopathy', 'Treatment with the hands, by someone qualified.', 45, 1, table, []),
  T('Craniosacral Therapy', 'Light touch at the head, spine and pelvis.', 45, 1, table, []),
  T('Physiotherapy', "Exercises and physical treatment on the doctor's advice.", 30, 1, table, []),
  T('Kneipp Affusion', 'Warm and cool water poured in turn over arms, legs or chest. Example length.', 15, 1, ['kneipp_hose', 'shower'], ['Towels'], true),
  T('Foot and Arm Bath', 'Feet or forearms in warm and cool water in turn. Example length.', 30, 1, ['foot_and_arm_tubs'], ['Towels']),
  T('Sitting Bath', 'Sitting in a tub of warm and cool water in turn. Example length.', 30, 1, ['sitting_bath_tub', 'shower'], ['Towels'], true),
  T('Herbal Full Bath', 'Lying in a warm bath with herbs. Example length.', 30, 1, ['bath_tub', 'shower'], ['Herbal bath additive', 'Towels'], true),
  T('Upper Body Wash', 'A cool wash of the upper body, then wrapped up warm. Example length.', 15, 1, table, ['Wash cloth', 'Towels'], true),
  T('Chest Compress', 'A moist cloth around the chest, covered with a dry one. Example length.', 30, 1, table, ['Linen cloth', 'Wool cloth'], true),
  T('Colon Hydrotherapy', "Rinsing the colon with a machine, on the doctor's advice. Example length.", 45, 1, ['colon_hydrotherapy_unit'], [], true),
  T('Enema', "Warm water enema, on the doctor's advice. Example length.", 30, 1, ['enema_set'], [], true),
  T('Exercise Bicycle Session', 'Cycling at a level the doctor sets, with someone present.', 30, 1, ['exercise_bicycle'], []),
  T('Personal Training', 'Movement and strength exercises, one to one.', 60, 1, ['mats'], []),
  T('Nutrition Talk', 'A talk about eating during the stay and at home afterwards.', 60, 1, [], []),
  { ...T('Consultation', 'BP and a talk with the doctor, who decides about the fast, the diet and the treatments.', 30, 1, ['bp_monitor', 'examination_bed'], []), consultation: true },
];

const common = ['Consultation', 'Liver Pack', 'Classic Massage', 'Full Body Massage', 'Foot Reflexology', 'Lymph Drainage', 'Physiotherapy', 'Kneipp Affusion', 'Foot and Arm Bath', 'Colon Hydrotherapy', 'Exercise Bicycle Session', 'Nutrition Talk'];

const water = ['kneipp_hose', 'foot_and_arm_tubs', 'sitting_bath_tub', 'bath_tub', 'shower'];
const rooms: Kind['rooms'] = [
  { name: 'Massage Room 1', amenities: table },
  { name: 'Massage Room 2', amenities: table },
  { name: 'Pack Room', amenities: table },
  { name: 'Water Room', amenities: water },
  { name: 'Colon Room', amenities: ['colon_hydrotherapy_unit', 'enema_set', 'shower'] },
  { name: 'Movement Room', amenities: ['mats', 'exercise_bicycle'] },
];

/** The same on a treatment day and a day without one. */
const D = (name: string, description: string, breakfast: string, lunch: string, dinner: string, snacks: string): StarterDiet => ({
  name, description,
  therapy_breakfast: breakfast, therapy_lunch: lunch, therapy_dinner: dinner, therapy_snacks: snacks,
  rest_breakfast: breakfast, rest_lunch: lunch, rest_dinner: dinner, rest_snacks: snacks,
});
const diets: StarterDiet[] = [
  { ...D('Wholefood vegetarian diet', 'The everyday diet, for guests who are not fasting and after building up.',
    'Porridge or muesli with fruit', 'Vegetables, potatoes or whole grains; salad', 'Vegetable soup; wholemeal bread', 'Fresh fruit'), purpose: 'everyday' },
  D('Preparation', 'Light vegetarian food before a fast. It goes on until the doctor dates the fast.',
    'Fresh fruit', 'Rice with steamed vegetables', 'Vegetable soup', 'Fresh fruit; herbal tea'),
  D('Fast (broth and juice)', 'Only on the days the doctor sets, with a check every morning. It goes on until the doctor dates the building up.',
    'Herbal tea with a little honey', 'Clear vegetable broth', 'Fresh fruit or vegetable juice', 'Water and herbal tea through the day'),
  { ...D('Building up after a fast', 'Four example days, then the everyday diet. The doctor changes the days: a longer fast needs more.',
    'Porridge with stewed fruit', 'Steamed vegetables and potatoes', 'Vegetable soup', 'Herbal tea; water'),
    steps: [
      { breakfast: 'Herbal tea; one ripe apple, raw or stewed, eaten slowly', lunch: 'Small bowl of vegetable soup', dinner: 'Potato soup' },
      { breakfast: 'Thin porridge with stewed apple', lunch: 'Steamed vegetables with a little potato', dinner: 'Vegetable soup; crispbread' },
      { breakfast: 'Porridge with stewed fruit', lunch: 'Potatoes, steamed vegetables, a little curd', dinner: 'Vegetable soup; crispbread' },
      { breakfast: 'Porridge with fresh fruit', lunch: 'Whole grains, vegetables, small salad', dinner: 'Vegetable soup; one slice of wholemeal bread' },
    ] },
];

/** Stays such clinics sell, by length of stay: never by days of fasting. */
const packages: Kind['packages'] = [['Supervised stay 7 days', 7, 60_000], ['Supervised stay 10 days', 10, 85_000], ['Supervised stay 14 days', 14, 115_000], ['Supervised stay 21 days', 21, 165_000]];

const starters: Starter[] = [
  { name: 'Classic stay', days: 7, lines: [['Liver Pack', 6], ['Kneipp Affusion', 5], ['Classic Massage', 2], ['Exercise Bicycle Session', 4]] },
  { name: 'Classic stay', days: 14, lines: [['Liver Pack', 12], ['Kneipp Affusion', 10], ['Classic Massage', 4], ['Exercise Bicycle Session', 8]] },
  { name: 'Rest and massage', days: 7, lines: [['Liver Pack', 6], ['Full Body Massage', 2], ['Foot Reflexology', 2], ['Foot and Arm Bath', 4]] },
];

const classes: StarterClass[] = [
  { name: 'Morning movement', start: '07:00', end: '07:30', optional: true },
  { name: 'Breakfast', start: '08:00', end: '08:30', notes: 'Diet per plan' },
  { name: 'Lunch', start: '12:00', end: '12:45', notes: 'Diet per plan' },
  { name: 'Midday rest', start: '13:00', end: '14:00', optional: true },
  { name: 'Guided walk', start: '16:00', end: '17:00', optional: true },
  { name: 'Dinner', start: '18:00', end: '18:45', notes: 'Diet per plan' },
  { name: 'Evening talk', start: '19:00', end: '19:45', optional: true },
];

export const fasting: Kind = { label: 'Supervised fasting', therapies, common, rooms, diets, packages, starters, classes, purification: false, facts: { own_treatments: true, doctor_sees_guests: true, morning_check: true }, words: { word_patient: 'Guest', word_therapist: 'Therapist', word_leaving: 'Departure' },
  examples: { ...PLAIN_EXAMPLES, therapy: 'Liver Pack', centre: 'Green Valley Clinic', qualification: 'MD' } };
