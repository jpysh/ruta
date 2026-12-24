import { T, type Kind, type LibraryTherapy, type Starter, type StarterClass, type StarterDiet, AYURVEDA_WORDS, PLAIN_EXAMPLES } from './kind.js';

/**
 * What an Indian nature-cure centre starts from (#1453). Every treatment, diet and
 * class is one such centres or the Health Ministry publish; the links, the lengths and
 * what is only our example are in docs/design/decisions/2026-12-24-naturopathy-lists.md.
 *
 * Minutes are the published treatment time with at least ten more for changing and the
 * room, on the app's own list of lengths. A line ending "example length" has no
 * published time. Men and women are treated apart (the ministry's draft standard), so
 * anything undressed for asks for a therapist of the patient's gender.
 */
const table = ['massage_table'];

const therapies: LibraryTherapy[] = [
  T('Full Body Massage', 'Oil massage of the whole body.', 60, 1, [...table, 'shower'], ['Sesame oil'], true),
  T('Partial Massage', 'Oil massage of one area, such as the back or legs.', 30, 1, table, ['Sesame oil'], true),
  T('Salt Glow Massage', 'The body rubbed with moist salt, then rinsed.', 60, 1, [...table, 'shower'], ['Salt'], true),
  T('Deep Tissue Massage', 'Slow, firm massage of the deeper muscles.', 60, 1, table, ['Sesame oil'], true),
  T('Reflexology', 'Pressure on points of the feet and hands.', 60, 1, [], []),
  T('Steam Bath', 'Sitting in a steam cabinet with the head outside.', 30, 1, ['steam', 'shower'], ['Cold towel for the head'], true),
  T('Local Steam', 'Steam directed at one part of the body.', 30, 1, ['steam'], []),
  T('Facial Steam', 'Steam for the face.', 30, 1, ['steam'], []),
  T('Sauna Bath', 'Dry heat in a sauna, then a shower. Example length.', 30, 1, ['sauna', 'shower'], [], true),
  T('Hip Bath', 'Sitting in a tub with the hips and lower abdomen in water.', 30, 1, ['hip_bath_tub'], [], true),
  T('Spinal Bath', 'Lying in a shallow tub that wets only the spine. Example length.', 30, 1, ['spinal_bath_tub'], [], true),
  T('Spinal Spray', 'A spray of water along the spine.', 30, 1, ['spinal_bath_tub'], [], true),
  T('Immersion Bath', 'Lying in a full tub of water.', 30, 1, ['immersion_tub'], [], true),
  T('Foot and Arm Bath', 'Feet and forearms in tubs of water.', 30, 1, ['foot_and_arm_tubs'], []),
  T('Hot Foot Bath', 'Feet in hot water, with a cold cloth on the head.', 30, 1, ['foot_and_arm_tubs'], ['Cold towel for the head']),
  T('Circular Jet Bath', 'Standing in fine jets of water from all sides.', 45, 1, ['circular_jet', 'shower'], [], true),
  T('Local Jet Spray', 'A jet of water on one area.', 30, 1, ['jet_spray', 'shower'], [], true),
  T('Under Water Massage', 'Massage with a jet of water while lying in a tub.', 30, 1, ['underwater_massage_tub'], [], true),
  T('Whirlpool Bath', 'Sitting in a tub of moving water.', 30, 1, ['whirlpool_tub'], [], true),
  T('Mud Pack', 'A pack of wet mud on the abdomen, eyes or a joint. Example length.', 30, 1, table, ['Mud', 'Muslin cloth']),
  T('Full Mud Bath', 'Mud over the whole body, dried and washed off.', 60, 1, ['mud_bath_bed', 'shower'], ['Mud'], true),
  T('Wet Sheet Pack', 'The body wrapped in a wet sheet and blankets. Example length.', 60, 1, table, ['Wet sheet', 'Woollen blankets'], true),
  T('Abdominal Pack', 'A wet cloth around the abdomen, covered with a dry one.', 30, 1, table, ['Muslin cloth', 'Woollen cloth']),
  T('Chest Pack', 'A wet cloth around the chest, covered with a dry one.', 30, 1, table, ['Muslin cloth', 'Woollen cloth'], true),
  T('Gastro-hepatic Pack', 'Hot and cold packs together over the upper abdomen.', 30, 1, table, ['Hot water bag', 'Ice bag', 'Muslin cloth']),
  T('Kidney Pack', 'Hot and cold packs together over the lower back.', 30, 1, table, ['Hot water bag', 'Ice bag', 'Muslin cloth']),
  T('Hot and Cold Fomentation', 'Hot and cold cloths in turn on one area.', 30, 1, table, ['Hot water bag', 'Ice bag', 'Towels']),
  T('Mustard Pack', 'A warm mustard paste on one area.', 30, 1, table, ['Mustard powder', 'Muslin cloth']),
  T('Rice Ganji and Turmeric', 'Rice starch and turmeric applied to the body, then washed off.', 45, 1, [...table, 'shower'], ['Rice ganji', 'Turmeric'], true),
  T('Enema', 'Plain warm water enema, on the doctor\'s advice. Example length.', 30, 1, ['enema_set'], [], true),
  T('Colon Hydrotherapy', 'Colon irrigation with a machine, on the doctor\'s advice.', 60, 1, ['colon_hydrotherapy_unit'], [], true),
  T('Acupressure', 'Finger pressure on points of the body.', 30, 1, [], []),
  T('Acupuncture', 'Fine needles at points of the body, by someone qualified.', 30, 1, table, ['Sterile needles']),
  T('Physiotherapy', 'Exercises and physical treatment on the doctor\'s advice. Example length.', 45, 1, table, []),
  T('Yoga Therapy', 'Yoga chosen for one patient, one to one.', 60, 1, ['yoga_mats'], []),
  T('Pranayama and Meditation', 'Breathing and meditation, one to one.', 60, 1, ['yoga_mats'], []),
  T('Jala Neti', 'Cleansing the nose with salted lukewarm water. Example length.', 15, 1, [], ['Neti pot', 'Salt']),
  { ...T('Consultation', 'BP and a talk with the doctor; the treatments and diet are reviewed.', 20, 1, ['bp_monitor', 'examination_bed'], []), consultation: true },
];

/** What the ministry's draft standard asks of the smallest inpatient centre, in the names centres use. */
const common = ['Consultation', 'Full Body Massage', 'Partial Massage', 'Steam Bath', 'Hip Bath', 'Spinal Bath', 'Immersion Bath', 'Foot and Arm Bath', 'Mud Pack', 'Full Mud Bath', 'Abdominal Pack', 'Hot and Cold Fomentation', 'Enema', 'Acupressure', 'Yoga Therapy'];

const baths = ['hip_bath_tub', 'spinal_bath_tub', 'immersion_tub', 'foot_and_arm_tubs', 'shower'];
const rooms: Kind['rooms'] = [
  { name: 'Massage Room 1', amenities: [...table, 'shower'] },
  { name: 'Massage Room 2', amenities: [...table, 'shower'] },
  { name: 'Hydrotherapy Room 1', amenities: baths },
  { name: 'Hydrotherapy Room 2', amenities: baths },
  { name: 'Jet and Whirlpool Room', amenities: ['circular_jet', 'jet_spray', 'underwater_massage_tub', 'whirlpool_tub', 'shower'] },
  { name: 'Steam and Sauna Room', amenities: ['steam', 'sauna', 'shower'] },
  { name: 'Mud Room', amenities: ['mud_bath_bed', ...table, 'shower'] },
  { name: 'Packs Room', amenities: table },
  { name: 'Enema and Colon Room', amenities: ['enema_set', 'colon_hydrotherapy_unit', 'shower'] },
  { name: 'Yoga Therapy Room', amenities: ['yoga_mats'] },
];

/** The same meals on a treatment day and a day without one: these diets do not tell them apart. */
const D = (name: string, description: string, breakfast: string, lunch: string, dinner: string, snacks: string): StarterDiet => ({
  name, description,
  therapy_breakfast: breakfast, therapy_lunch: lunch, therapy_dinner: dinner, therapy_snacks: snacks,
  rest_breakfast: breakfast, rest_lunch: lunch, rest_dinner: dinner, rest_snacks: snacks,
});
const CONSTRUCTIVE = 'Constructive diet';
const diets: StarterDiet[] = [
  { ...D(CONSTRUCTIVE, 'The everyday wholesome diet: whole grains, pulses, sprouts, vegetables and curd.',
    'Sprouts and fresh fruit', 'Unpolished rice or millet roti; dal; boiled vegetables; curd', 'Whole wheat roti; boiled vegetables', 'Fresh fruit'), purpose: 'everyday' },
  D('Soothing diet', 'Light food that is easy to digest. The doctor sets the days.',
    'Daliya; fresh fruit', 'Khichdi; boiled vegetables', 'Daliya or khichdi; boiled vegetables', 'Fresh fruit'),
  D('Eliminative diet (juices and liquids)', 'Liquids only, for the days the doctor sets and no longer.',
    'Lemon juice or citrus fruit juice', 'Vegetable soup; buttermilk', 'Vegetable soup', 'Tender coconut water; wheatgrass juice'),
];

const packages: Kind['packages'] = [['Nature cure 7 days', 7, 10_000], ['Nature cure 14 days', 14, 18_000], ['Nature cure 21 days', 21, 25_000]];

/** The programmes such centres sell, by name; how many of each treatment is our example. Never an enema, colon treatment or a liquid diet: the doctor sets those. */
const starters: Starter[] = [
  { name: 'Yoga and naturopathy', days: 7, diet: CONSTRUCTIVE, lines: [['Mud Pack', 7], ['Hip Bath', 4], ['Full Body Massage', 3], ['Steam Bath', 3]] },
  { name: 'Yoga and naturopathy', days: 14, diet: CONSTRUCTIVE, lines: [['Mud Pack', 14], ['Hip Bath', 8], ['Full Body Massage', 6], ['Steam Bath', 6]] },
  { name: 'Weight management', days: 14, lines: [['Mud Pack', 14], ['Yoga Therapy', 10], ['Full Body Massage', 6], ['Steam Bath', 6]] },
  { name: 'Pain management', days: 7, lines: [['Partial Massage', 5], ['Hot and Cold Fomentation', 5], ['Yoga Therapy', 4]] },
  { name: 'Pain management', days: 14, lines: [['Partial Massage', 10], ['Hot and Cold Fomentation', 10], ['Yoga Therapy', 8]] },
];

const classes: StarterClass[] = [
  { name: 'Cleansing kriyas', start: '06:00', end: '06:30', optional: true },
  { name: 'Morning Yoga', start: '06:30', end: '07:45', optional: true },
  { name: 'Breakfast', start: '08:00', end: '08:30', notes: 'Diet per plan' },
  { name: 'Lunch', start: '12:00', end: '13:00' },
  { name: 'Evening Yoga', start: '17:00', end: '18:00', optional: true },
  { name: 'Pranayama and chanting', start: '18:15', end: '19:00', optional: true },
  { name: 'Dinner', start: '19:00', end: '20:00' },
  { name: 'Health talk', start: '20:00', end: '20:30', optional: true },
];

export const naturopathy: Kind = { label: 'Naturopathy', therapies, common, rooms, diets, packages, starters, classes, purification: false, facts: { own_treatments: true, doctor_sees_guests: true, morning_check: false }, words: AYURVEDA_WORDS,
  examples: { ...PLAIN_EXAMPLES, therapy: 'Hip Bath', centre: 'Green Valley Nature Cure', qualification: 'BNYS', phones: '+91 90000 00000', website: 'yourcentre.in', email: 'care@yourcentre.in' } };
