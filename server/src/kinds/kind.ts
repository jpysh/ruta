/**
 * A kind of centre is a starter pack (#1453): the lists a centre of that kind starts
 * from, all of them changeable afterwards. One file per kind holds them, so a new kind
 * is a data file. No rule about a booking ever asks what kind a centre is.
 */

export type LibraryTherapy = {
  name: string; description: string; minutes: number; staff: number;
  amenities: string[]; products: string[]; gender: boolean; consultation?: boolean; once?: boolean; purification?: boolean; before?: boolean;
};

/** A meal a plan leaves out is written as none by the database. */
type Meals = Partial<Record<`${'therapy' | 'rest'}_${'breakfast' | 'lunch' | 'dinner' | 'snacks'}`, string>>;
export type StarterDiet = Meals & { name: string; description: string; purpose?: 'everyday' | 'before_purification' | 'oleation' | 'after_purification'; steps?: { breakfast?: string; lunch?: string; dinner?: string; snacks?: string }[] };
/** A course by complaint or programme: its diet and therapies by name, each with its sessions. */
export type Starter = { name: string; days: number; diet?: string; lines: [string, number][] };

/** Weekly, every day unless `days` names them. An optional one may be missed for a treatment. */
export type StarterClass = { name: string; start: string; end: string; optional?: boolean; notes?: string; days?: string[];
  /** First and last day of stay instead of every day: 1 is arrival, -1 the last day. */
  stay?: [number, number];
  /** A room of this kind's list. */
  room?: string };

/** Guests have their own treatments; a doctor sees guests; someone checks every guest each morning. */
export type Facts = { own_treatments: boolean; doctor_sees_guests: boolean; morning_check: boolean };

/** Greyed examples shown in empty fields, so no other kind of centre reads Ayurveda's. */
export type Examples = { therapy: string; centre: string; qualification: string; medicine: string; name_local: string; registration_line: string; accreditation_line: string; phones: string; email: string; website: string };
export const PLAIN_EXAMPLES = { name_local: 'The name as your guests write it', registration_line: 'Registration number', accreditation_line: 'Accreditation, if you hold one', phones: '+00 000 000000', email: 'care@yourcentre.com', website: 'yourcentre.com', medicine: 'Name of the medicine' };

/** The words a centre of this kind starts with (Settings can change them). */
export const AYURVEDA_WORDS = { word_patient: 'Patient', word_therapist: 'Therapist', word_leaving: 'Discharge' };

export type Kind = {
  /** As the admin picks it. */
  label: string;
  therapies: LibraryTherapy[];
  /** What most such centres offer (#1020), Consultation first: ticked for a new centre. */
  common: string[];
  rooms: { name: string; amenities: string[] }[];
  diets: StarterDiet[];
  /** Name, days, price in whole rupees: every one is an example price. */
  packages: [string, number, number][];
  starters: Starter[];
  /** The day's classes and meals. */
  classes: StarterClass[];
  /** Whether it gives purifications and works with doshas: their switches and lines show only then. */
  purification: boolean;
  /** The plain facts this kind starts with (Settings can change them). What the app does follows these, never the kind's name. */
  facts: Facts;
  words: typeof AYURVEDA_WORDS;
  examples: Examples;
};

export const T = (name: string, description: string, minutes: number, staff: number, amenities: string[], products: string[], gender = false): LibraryTherapy =>
  ({ name, description, minutes, staff, amenities, products, gender });
