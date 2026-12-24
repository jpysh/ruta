import { T, type Kind, type LibraryTherapy, type StarterClass, type StarterDiet, PLAIN_EXAMPLES } from './kind.js';

/**
 * What a residential yoga or meditation centre starts from. Guests share one timetable: most of it every
 * day, some of it by day of stay. The shape of the day is one such centres publish; the exact hours, the
 * rooms, the prices and the menus are only our example. Links in docs/design/decisions/2026-12-24-yoga-lists.md.
 *
 * Nobody has treatments of their own and no doctor sees guests. The few in the library are for a centre
 * that sells a massage or a private class on top.
 */
const therapies: LibraryTherapy[] = [
  T('Relaxing Massage', 'Oil massage of the whole body.', 75, 1, ['massage_table'], ['Massage oil'], true),
  T('Thai Yoga Massage', 'Stretches and pressure on a mat, in loose clothes.', 105, 1, ['yoga_mats'], [], true),
  T('Private Yoga', 'A yoga session for one guest.', 75, 1, ['yoga_mats'], []),
  T('Private Meditation', 'Guided breathing and meditation for one guest.', 45, 1, ['yoga_mats'], []),
];

const rooms: Kind['rooms'] = [
  { name: 'Yoga Hall', amenities: ['yoga_mats'] },
  { name: 'Meditation Hall', amenities: ['yoga_mats'] },
  { name: 'Massage Room', amenities: ['massage_table'] },
];

const D = (name: string, description: string, breakfast: string, lunch: string, dinner: string, snacks: string): StarterDiet => ({
  name, description,
  therapy_breakfast: breakfast, therapy_lunch: lunch, therapy_dinner: dinner, therapy_snacks: snacks,
  rest_breakfast: breakfast, rest_lunch: lunch, rest_dinner: dinner, rest_snacks: snacks,
});
const diets: StarterDiet[] = [
  { ...D('Vegetarian menu', 'The everyday menu. No meat, fish or eggs.', 'Fruit; porridge; yoghurt', 'Rice or bread; pulses; two vegetables; salad', 'Soup; a light dish with vegetables', 'Fruit; herbal tea'), purpose: 'everyday' },
  D('Vegan menu', 'No meat, fish, eggs or milk.', 'Fruit; porridge made with water or plant milk', 'Rice or bread; pulses; two vegetables; salad', 'Soup; a light dish with vegetables', 'Fruit; herbal tea'),
];

/** Where two overlap, the class by day of stay is for its own guests and the daily one for the rest. */
const classes: StarterClass[] = [
  { name: 'Morning meditation', start: '06:30', end: '07:15', room: 'Meditation Hall' },
  { name: 'Morning yoga', start: '07:30', end: '08:30', room: 'Yoga Hall' },
  { name: 'Breakfast', start: '08:45', end: '09:45' },
  { name: 'Karma yoga', start: '10:00', end: '11:00', optional: true },
  { name: 'Lunch', start: '12:30', end: '13:30' },
  { name: 'Evening yoga', start: '17:00', end: '18:15', room: 'Yoga Hall' },
  { name: 'Dinner', start: '18:30', end: '19:30' },
  { name: 'Evening meditation', start: '20:00', end: '20:45', room: 'Meditation Hall' },
  { name: 'Welcome circle', start: '19:30', end: '20:00', room: 'Yoga Hall', stay: [1, 1] },
  { name: 'Silence begins', start: '21:00', end: '21:15', room: 'Yoga Hall', stay: [1, 1] },
  { name: 'Silence ends', start: '09:45', end: '10:00', room: 'Yoga Hall', stay: [-2, -2] },
  { name: 'Closing circle', start: '11:15', end: '12:00', room: 'Yoga Hall', stay: [-1, -1] },
];

export const yoga: Kind = {
  label: 'Yoga and meditation', therapies, common: [], rooms, diets, packages: [['Yoga stay 3 days', 3, 12_000], ['Yoga stay 5 days', 5, 20_000], ['Yoga week', 7, 27_000]], starters: [], classes,
  purification: false, facts: { own_treatments: false, doctor_sees_guests: false, morning_check: false }, words: { word_patient: 'Guest', word_therapist: 'Teacher', word_leaving: 'Departure' },
  examples: { ...PLAIN_EXAMPLES, therapy: 'Private Yoga', centre: 'Green Valley Yoga', qualification: '500-hour yoga teacher training' },
};
