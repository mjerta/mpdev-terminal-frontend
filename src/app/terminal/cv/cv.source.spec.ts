import { CURRENT_CV } from './cv.model';
import { StaticCvSource } from './cv.source';

describe('StaticCvSource', () => {
  it('resolves the same structured profile the terminal will render', async () => {
    await expect(new StaticCvSource().load()).resolves.toBe(CURRENT_CV);
  });
});
