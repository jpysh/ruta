/** A centre's own words (spa: Guest, Departure) change wording only, and an Ayurveda centre's wording not at all. */
import assert from 'node:assert/strict';
import { inWords, setWords } from '../words.js';

const line = 'PATIENTS: a patient’s therapist. Discharge summary, discharged. PATIENT_OFF';
assert.equal(inWords(line), line);
setWords({ word_patient: 'Guest', word_therapist: 'Teacher', word_leaving: 'Departure' });
assert.equal(inWords(line), 'GUESTS: a guest’s teacher. Departure summary, departed. PATIENT_OFF');
console.log('PASS words');
