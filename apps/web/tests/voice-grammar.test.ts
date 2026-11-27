import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VOICE_GRAMMAR } from '../src/services/voice/commands';

describe('gramática del reconocedor', () => {
  it('scripts/stt/grammar.json coincide con lo que entiende el parser', () => {
    const file = JSON.parse(readFileSync(new URL('../../../scripts/stt/grammar.json', import.meta.url), 'utf8')) as string[];
    // Si falla: regenerar con `npx tsx` (ver scripts/stt/README.md); así el reconocedor nunca oye palabras que el parser ignora.
    expect(file).toEqual(VOICE_GRAMMAR);
  });
});
