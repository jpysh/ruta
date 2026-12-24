import { T, type Kind, type LibraryTherapy, type Starter, type StarterClass, type StarterDiet, AYURVEDA_WORDS } from './kind.js';

/**
 * The standard therapy library (#219): what a residential Ayurveda centre
 * commonly offers, with a line for the admin, the minutes a booking holds
 * (hands-on time plus the room's turnaround), how many therapists, what the
 * room needs and what the therapist brings. The demo centre is seeded from it,
 * and Therapies → Add from library imports any of it, edited first.
 * Researched Sept 2026 from Kerala centres' published treatment lists; the
 * maintainer corrects it in #219.
 */
const table = ['massage_table'];

const therapies: LibraryTherapy[] = [
  T('Abhyanga', 'Full-body warm oil massage with synchronised strokes.', 75, 2, [...table, 'shower'], ['Ksheerabala oil'], true),
  T('Shirodhara', 'A steady stream of warm oil on the forehead; calms the mind, helps sleep.', 75, 1, [...table, 'shirodhara_stand'], ['Ksheerabala oil', 'Brahmi oil']),
  T('Takradhara', 'Medicated buttermilk poured on the forehead; for stress, psoriasis, insomnia.', 75, 1, [...table, 'shirodhara_stand'], ['Buttermilk', 'Amalaki']),
  T('Ksheeradhara', 'Medicated milk poured over the head or body; cooling.', 75, 1, [...table, 'dhara_stand'], ['Milk', 'Bala decoction']),
  T('Kashayadhara', 'Warm herbal decoction poured over the body; for joint pain and swelling.', 75, 2, [...table, 'dhara_stand', 'shower'], ['Dashamoola kashaya'], true),
  T('Pizhichil', 'Warm oil squeezed over the body from cloths while it is massaged.', 105, 2, [...table, 'shower'], ['Dhanwantaram oil'], true),
  T('Njavarakizhi', 'Boluses of Njavara rice cooked in milk and herbs, massaged over the body.', 105, 2, [...table, 'rice_boluses', 'shower'], ['Njavara rice', 'Milk', 'Bala decoction'], true),
  T('Elakizhi', 'Hot boluses of medicinal leaves massaged over painful joints and muscles.', 75, 2, [...table, 'shower'], ['Fresh leaves', 'Murivenna oil'], true),
  T('Podikizhi', 'Hot boluses of herbal powder; for stiffness and swelling.', 75, 2, [...table, 'shower'], ['Kolakulathadi powder'], true),
  T('Jambira Pinda Sweda', 'Hot boluses of lemon and herbs; for arthritis and sprains.', 75, 2, [...table, 'shower'], ['Lemon', 'Turmeric', 'Kottamchukkadi oil'], true),
  T('Udvartana', 'Upward massage with dry herbal powder; for weight and circulation.', 75, 2, [...table, 'herbal_paste', 'shower'], ['Triphala powder'], true),
  T('Bashpa Sweda', 'Whole-body herbal steam in a steam box after oil.', 45, 1, ['steam', 'shower'], ['Dashamoola decoction'], true),
  T('Nadi Sweda', 'Herbal steam directed at one part of the body through a tube.', 30, 1, ['steam'], ['Dashamoola decoction']),
  T('Avagaha Sweda', 'Sitting in a warm herbal decoction bath.', 60, 1, ['shower'], ['Herbal decoction'], true),
  T('Kati Vasti', 'Warm oil held on the lower back in a dough ring; for back pain.', 60, 1, [...table, 'herbal_paste'], ['Sahacharadi oil', 'Black gram flour']),
  T('Greeva Vasti', 'Warm oil held on the neck in a dough ring; for neck pain.', 60, 1, [...table, 'herbal_paste'], ['Mahanarayana oil', 'Black gram flour']),
  T('Janu Vasti', 'Warm oil held on the knee in a dough ring; for knee pain.', 60, 1, [...table, 'herbal_paste'], ['Murivenna oil', 'Black gram flour']),
  T('Hridaya Vasti', 'Warm oil held over the heart in a dough ring; calming.', 60, 1, [...table, 'herbal_paste'], ['Arjuna oil', 'Black gram flour']),
  T('Shirovasti', 'Warm oil held on the head in a leather cap; for neurological complaints.', 75, 1, [...table, 'herbal_oil'], ['Ksheerabala oil', 'Black gram flour']),
  T('Netra Tarpana', 'Medicated ghee held over the eyes; for tired and dry eyes.', 45, 1, [...table, 'herbal_paste'], ['Triphala ghee', 'Black gram flour']),
  T('Nasya', 'Medicated oil in the nose after a face massage and steam; clears the head.', 40, 1, [...table, 'steam'], ['Anu taila']),
  T('Karnapoorana', 'Warm medicated oil held in the ears.', 30, 1, table, ['Bilva oil']),
  T('Gandusha', 'Medicated oil held in the mouth; for gums and voice.', 20, 1, [], ['Sesame oil']),
  T('Kavala', 'Gargling with a herbal decoction.', 20, 1, [], ['Triphala decoction']),
  T('Mukha Lepam', 'Herbal face pack after a face massage.', 45, 1, [...table, 'herbal_paste'], ['Kumkumadi oil', 'Herbal face powder']),
  T('Lepam', 'Medicated paste on a painful or swollen joint.', 45, 1, [...table, 'herbal_paste'], ['Kottamchukkadi paste']),
  T('Talapothichil', 'Cooling herbal paste on the head, wrapped in leaves.', 60, 1, [...table, 'herbal_paste'], ['Amalaki paste', 'Buttermilk', 'Banana leaves']),
  T('Thalam', 'Medicated oil and powder on the crown of the head.', 20, 1, [], ['Kachooradi powder', 'Ksheerabala oil']),
  T('Padabhyanga', 'Foot massage with warm oil.', 40, 1, [], ['Ksheerabala oil'], true),
  T('Marma Massage', 'Gentle pressure on the body\'s marma points with oil.', 75, 1, [...table, 'herbal_oil'], ['Mahanarayana oil'], true),
  { ...T('Snehapana', 'A measured dose of medicated ghee taken in the morning, before a cleanse.', 20, 1, [], ['Tiktaka ghee']), before: true },
  { ...T('Vamana', 'Therapeutic vomiting under supervision, one morning of the course.', 120, 2, ['shower'], ['Madanaphala', 'Milk', 'Rock salt'], true), once: true, purification: true },
  { ...T('Virechana', 'Therapeutic purgation, given in the morning and watched through the day.', 60, 1, [], ['Trivrit lehyam', 'Castor oil']), once: true, purification: true },
  T('Kashaya Vasti', 'Decoction enema (Niruha), given on an empty stomach.', 60, 1, [...table, 'shower'], ['Dashamoola decoction', 'Honey', 'Rock salt'], true),
  T('Anuvasana Vasti', 'Oil enema, given after a meal.', 45, 1, [...table, 'shower'], ['Sahacharadi oil'], true),
  T('Uttara Vasti', 'Medicated oil through the urinary or genital tract; by a doctor.', 45, 1, table, ['Medicated oil'], true),
  T('Jalaukavacharana', 'Leech therapy on a local area.', 60, 1, table, ['Leeches', 'Turmeric']),
  T('Agnikarma', 'Heat applied with a metal rod to a painful point.', 45, 1, table, ['Panchadhatu rod', 'Aloe vera']),
  T('Mukhabhyanga', 'Face and head massage with oil.', 40, 1, table, ['Kumkumadi oil'], true),
  { ...T('Consultation', 'Pulse, BP and a talk with the doctor; the plan is reviewed.', 20, 1, ['bp_monitor', 'examination_bed'], []), consultation: true },
];

/**
 * What most centres offer (#1020), Consultation first: a new centre gets these
 * ticked, edits them, and adds the rest only if it gives them.
 */
const common = ['Consultation', 'Abhyanga', 'Shirodhara', 'Pizhichil', 'Njavarakizhi', 'Elakizhi', 'Podikizhi', 'Udvartana', 'Bashpa Sweda', 'Kati Vasti', 'Greeva Vasti', 'Janu Vasti', 'Nasya', 'Netra Tarpana', 'Padabhyanga'];

// Every other room is fully equipped; with only the first four amenities
// everywhere, dhara, kizhi and lepam therapies could never be booked.
const roomNames = [
  'Dhanvantari', 'Nasatya', 'Dasra', 'Shiva', 'Vishnu', 'Lakshmi', 'Parvati', 'Ganesha',
  'Hanuman', 'Saraswati', 'Surya', 'Chandra', 'Agni', 'Vayu', 'Indra', 'Varuna', 'Kubera', 'Yama', 'Brahma', 'Narada'
];

export const amenitiesSet = ['massage_table','shower','steam','herbal_oil','shirodhara_stand','dhara_stand','rice_boluses','herbal_paste'];
const rooms = roomNames.map((name, i) => ({ name, amenities: i % 2 ? amenitiesSet : amenitiesSet.slice(0, 4) }));

/**
 * Five plans to start from, so a fresh install has something to assign on day
 * one. They are written from the classical regimens a residential Ayurveda
 * centre actually runs, but they are a starting point, not a prescription — a
 * centre's own plans differ, and the physician edits these in the Diet tab.
 *
 * Quantities, and the step a patient is on, are deliberately not fixed here:
 * they are set per patient per day, which is what the per-day override on the
 * day sheet is for.
 *
 * Written from, not copied from:
 *   - Samsarjana krama, the graduated return to normal food after purification:
 *     https://www.easyayurveda.com/samsarjana-krama/
 *     https://jaims.in/jaims/article/download/5768/10599?inline=1
 *   - Snehapana, internal oleation:
 *     https://ayurvaid.com/treatments/snehapana/
 *     https://www.fitsri.com/articles/snehapana-internal-oleation-benefits-procedure
 *   - Sattvic diet and mitahara, moderate eating:
 *     https://en.wikipedia.org/wiki/Sattvic_diet
 *     https://en.wikipedia.org/wiki/Mitahara
 *   - Deepana and pachana, the preparatory phase before purification:
 *     https://irjay.com/index.php/irjay/article/view/883
 *     https://arogyaayu.com/ayurveda/panchkarma/purvakarma/dipana-pachana-karma/
 *   - Sthaulya (medoroga), and the langhana/rukshana regimen for it:
 *     https://jaims.in/jaims/article/download/3934/5899?inline=1
 *     https://www.ovid.com/jnls/joay/fulltext/10.4103/joa.joa_71_20~wholesome-ayurvedic-diet-and-lifestyle-for-sthaulya-obesity
 *
 * The five cover the arc a residential centre actually runs: an everyday plan,
 * the three phases of a purification (before, during, after), and the commonest
 * standalone programme. A centre that runs something else adds its own.
 *
 * Each plan carries two sides. `therapy_*` is what a patient eats on a day they
 * are treated; `rest_*` is a day without treatment. Both are needed because a
 * resident eats every day.
 */
const diets: StarterDiet[] = [
  {
    name: 'General sattvic plan',
    purpose: 'everyday',
    description:
      'Everyday plan for a patient with no specific restriction. Freshly cooked, warm, moderate portions, the largest meal at midday.',
    therapy_breakfast: 'Mung dal porridge or vegetable upma; soaked almonds; ginger tea',
    therapy_lunch: 'Khichdi with seasonal vegetables and ghee; small salad',
    therapy_dinner: 'Light vegetable soup; one chapati with ghee; steamed greens',
    therapy_snacks: 'Seasonal fruit; buttermilk with roasted cumin',
    rest_breakfast: 'Vegetable upma or poha; soaked almonds; herbal tea',
    rest_lunch: 'Rice, dal, two seasonal vegetables, curd, salad',
    rest_dinner: 'Chapati with a light vegetable curry',
    rest_snacks: 'Seasonal fruit; roasted chana',
  },
  {
    name: 'Internal oleation (snehapana)',
    purpose: 'oleation',
    description:
      'Days on medicated ghee. The dose is set by the physician each morning and is deliberately not fixed here; what is fixed is that nothing follows it until the patient is genuinely hungry.',
    therapy_breakfast: 'Medicated ghee before sunrise, on an empty stomach; warm water after',
    therapy_lunch: 'Nothing until true hunger; then thin rice gruel',
    therapy_dinner: 'Thin rice gruel or clear soup, early',
    therapy_snacks: 'Warm water only',
    rest_breakfast: 'Thin rice gruel, warm',
    rest_lunch: 'Soft khichdi with a little ghee; cooked bottle gourd',
    rest_dinner: 'Rice gruel or light vegetable soup',
    rest_snacks: 'Warm water only',
  },
  {
    name: 'After purification (samsarjana krama)',
    purpose: 'after_purification',
    description:
      'The graduated return to normal food after vamana or virechana. The step a patient is on is set by the physician each day and depends on how the purification went — this plan describes the ladder, not the rung.',
    therapy_breakfast: 'Thin rice gruel (peya), small quantity',
    therapy_lunch: 'Thicker gruel (vilepi) as digestion returns',
    therapy_dinner: 'Thin rice gruel, warm',
    therapy_snacks: 'Warm water only',
    rest_breakfast: 'Vilepi, or soft rice with a little ghee at later steps',
    rest_lunch: 'Mung soup without fat (akrita yusha), then with ghee and mild spices (krita yusha)',
    rest_dinner: 'Soft rice with mung soup',
    rest_snacks: 'Warm water; buttermilk at later steps if advised',
    // The ladder for a middle-strength purification: two days at each rung.
    steps: [
      { breakfast: 'Thin rice gruel (peya)', lunch: 'Thin rice gruel (peya)', dinner: 'Thin rice gruel (peya)' },
      { breakfast: 'Thin rice gruel (peya)', lunch: 'Thicker gruel (vilepi)', dinner: 'Thicker gruel (vilepi)' },
      { breakfast: 'Thicker gruel (vilepi)', lunch: 'Thicker gruel (vilepi)', dinner: 'Mung soup without fat (akrita yusha)' },
      { breakfast: 'Thicker gruel (vilepi)', lunch: 'Soft rice with akrita yusha', dinner: 'Mung soup without fat (akrita yusha)' },
      { breakfast: 'Soft rice with a little ghee', lunch: 'Soft rice with mung soup, ghee and mild spices (krita yusha)', dinner: 'Krita yusha' },
      { breakfast: 'Soft rice with a little ghee', lunch: 'Soft rice, krita yusha, one cooked vegetable', dinner: 'Soft rice with krita yusha' },
    ],
  },
  {
    name: 'Before purification (deepana–pachana)',
    purpose: 'before_purification',
    description:
      'The preparatory days that kindle digestion and clear ama before oleation begins. Food is deliberately lighter than the patient wants; the point is to arrive at genuine hunger, which is the sign the physician is waiting for.',
    therapy_breakfast: 'Warm water with ginger; thin gruel only if hungry',
    therapy_lunch: 'Mung soup with ginger, pepper and long pepper; soft rice, small quantity',
    therapy_dinner: 'Clear vegetable soup, early and light',
    therapy_snacks: 'Warm water; nothing between meals',
    rest_breakfast: 'Warm water with ginger; thin gruel only if hungry',
    rest_lunch: 'Soft rice with mung soup and digestive spices; cooked bitter gourd or drumstick',
    rest_dinner: 'Thin gruel or clear soup, early',
    rest_snacks: 'Warm water; buttermilk with roasted cumin at midday if advised',
  },
  {
    name: 'Weight and metabolism (sthaulya)',
    description:
      'For a patient on a weight or metabolic programme. Drier and lighter than the general plan, with the largest meal at midday and nothing after dark. Written as a regimen, not a calorie count; portions are set per patient.',
    therapy_breakfast: 'Warm water with honey if advised; roasted barley or millet porridge, no sugar',
    therapy_lunch: 'Barley or millet roti; mung dal; two cooked vegetables with little oil; small salad',
    therapy_dinner: 'Clear vegetable soup with pepper; no rice, no wheat after dark',
    therapy_snacks: 'Buttermilk with roasted cumin; warm water. No fruit juice, no milk sweets',
    rest_breakfast: 'Roasted barley or millet porridge; a few soaked almonds',
    rest_lunch: 'Barley or millet roti; horse gram or mung soup; two cooked vegetables; salad',
    rest_dinner: 'Vegetable soup or steamed greens, early',
    rest_snacks: 'Buttermilk; warm water',
  },
];

/**
 * What a patient on each plan is usually told (#355): medication and how to eat around
 * treatment are the patient's own, so the demo seed gives them to some patients from here.
 */
export const usualNotes: Record<string, { medication: string; before_treatment: string; after_treatment: string }> = {
  'General sattvic plan': {
    medication: 'As prescribed. Midday is the main meal; nothing cold or fizzy',
    before_treatment: 'Nothing heavy within two hours of treatment',
    after_treatment: 'Rest; warm water for the first hour; eat once hunger returns',
  },
  'Internal oleation (snehapana)': {
    medication: 'Ghee dose set each morning; last meal ten hours before',
    before_treatment: 'Confirm the dose with the physician; the previous evening meal light and early',
    after_treatment: 'Warm water only while the taste of ghee remains; report nausea or heaviness the same day',
  },
  'After purification (samsarjana krama)': {
    medication: 'As prescribed. Appetite, stool and energy reported daily',
    before_treatment: 'Confirm the current step with the physician before the first meal',
    after_treatment: 'Do not advance a step without instruction; step back if there is heaviness or no appetite',
  },
  'Before purification (deepana–pachana)': {
    medication: 'Digestive preparations before meals as prescribed. Nothing cold, no curd, no fried food',
    before_treatment: 'Eat only when hungry, never by the clock; skip a meal rather than eat without appetite',
    after_treatment: 'Report appetite, stool and coating on the tongue daily — these decide when oleation starts',
  },
  'Weight and metabolism (sthaulya)': {
    medication: 'As prescribed. No day sleep; walk after meals',
    before_treatment: 'Udvartana and similar dry treatments are given on an empty stomach — nothing for two hours before',
    after_treatment: 'Warm water, not cold; do not lie down straight after the treatment',
  },
};

// Some figures are the maintainer's own centre's, from the design round.
const packages: Kind['packages'] = [
  ['Panchakarma 3 days', 3, 16_000],
  ['Panchakarma 5 days', 5, 26_500],
  ['Panchakarma 7 days', 7, 37_200],
  ['Panchakarma 10 days', 10, 51_200],
  ['Panchakarma 12 days', 12, 61_000],
  ['Panchakarma 14 days', 14, 70_750],
  ['Panchakarma 21 days', 21, 98_750],
  ['Panchakarma 28 days', 28, 127_000],
  ['Panchakarma 40 days', 40, 176_000],
  ['Panchakarma 45 days', 45, 195_000],
];

/**
 * Starters by complaint or programme until the centre saves its own (#1015, #1428): an
 * admin adds the therapies they offer, not the ailments they treat, so each default keeps
 * only the therapies this centre has, and one left with fewer than two is not offered.
 * One name can hold a week and a fortnight; the sheet picks by the plan's length. The day
 * counts are examples, and a line's place in the list is its place in the stay. Never a
 * Snehapana, Vamana, Virechana or enema course: the doctor sets those.
 */
const SATTVIC = 'General sattvic plan';
const starters: Starter[] = [
  { name: 'Rejuvenation', days: 7, diet: SATTVIC, lines: [['Abhyanga', 7], ['Shirodhara', 4], ['Njavarakizhi', 3]] },
  { name: 'Rejuvenation', days: 14, diet: SATTVIC, lines: [['Abhyanga', 14], ['Shirodhara', 7], ['Njavarakizhi', 7]] },
  { name: 'Gentle detox', days: 7, diet: SATTVIC, lines: [['Abhyanga', 7], ['Bashpa Sweda', 5], ['Udvartana', 2]] },
  { name: 'Gentle detox', days: 14, diet: SATTVIC, lines: [['Abhyanga', 14], ['Bashpa Sweda', 10], ['Udvartana', 4]] },
  { name: 'Stress and sleep', days: 7, lines: [['Abhyanga', 7], ['Shirodhara', 5], ['Padabhyanga', 2]] },
  { name: 'Back pain', days: 7, lines: [['Abhyanga', 5], ['Kati Vasti', 5], ['Elakizhi', 3]] },
  { name: 'Weight', days: 14, diet: 'Weight and metabolism (sthaulya)', lines: [['Udvartana', 14], ['Bashpa Sweda', 10], ['Podikizhi', 4]] },
  { name: 'Knees and joints', days: 7, lines: [['Abhyanga', 5], ['Janu Vasti', 5], ['Podikizhi', 3]] },
  { name: 'Eyes', days: 7, lines: [['Netra Tarpana', 5], ['Nasya', 5], ['Mukhabhyanga', 2]] },
  { name: 'Monsoon', days: 7, diet: SATTVIC, lines: [['Abhyanga', 7], ['Elakizhi', 4], ['Shirodhara', 3]] },
  { name: 'Monsoon', days: 14, diet: SATTVIC, lines: [['Abhyanga', 14], ['Elakizhi', 7], ['Pizhichil', 7]] },
];

const classes: StarterClass[] = [
  { name: 'Morning Yoga', start: '07:00', end: '08:00', optional: true },
  { name: 'Morning Prayer Meditation', start: '08:30', end: '09:00', optional: true },
  { name: 'Breakfast', start: '08:00', end: '08:45', notes: 'Diet per plan' },
  { name: 'Lunch', start: '12:30', end: '13:30' },
  { name: 'Snacks', start: '16:30', end: '17:00', optional: true },
  { name: 'Evening Yoga', start: '17:00', end: '18:00', optional: true },
  { name: 'Evening Prayer Meditation', start: '18:00', end: '19:00', optional: true },
  { name: 'Dinner', start: '19:30', end: '20:15' },
  // Mondays the havan runs over the morning prayer, and replaces it: where two
  // events overlap, the more specific one is the one that happens.
  { name: 'Temple Havan Ritual', start: '08:30', end: '09:30', days: ['monday'] },
];

export const ayurveda: Kind = { label: 'Ayurveda', therapies, common, rooms, diets, packages, starters, classes, purification: true, facts: { own_treatments: true, doctor_sees_guests: true, morning_check: false }, words: AYURVEDA_WORDS,
  examples: { therapy: 'Abhyanga', centre: 'Green Valley Ayurveda', qualification: 'BAMS, MD (Panchakarma)', medicine: 'Tab. Yograj Guggulu', name_local: 'हिमालय आयुर्वेद रिट्रीट', registration_line: 'Registered under the Societies Registration Act…', accreditation_line: 'NABH Accreditation No. …', phones: '+91 5966 000000, +91 90000 00000', email: 'care@yourcentre.in', website: 'yourcentre.in' } };
