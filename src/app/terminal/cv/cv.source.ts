import { Injectable, InjectionToken } from '@angular/core';
import { CURRENT_CV, CvProfile } from './cv.model';

/**
 * Where the terminal gets a CV. Asynchronous from the start so a later HTTP or
 * LinkedIn-backed implementation does not change the command or the component.
 */
export abstract class CvSource {
  abstract load(): Promise<CvProfile>;
}

/** The current implementation: a local, public-profile snapshot. */
@Injectable({ providedIn: 'root' })
export class StaticCvSource extends CvSource {
  load(): Promise<CvProfile> {
    return Promise.resolve(CURRENT_CV);
  }
}

/** Replace this provider to connect the same `cv` command to a remote source. */
export const CV_SOURCE = new InjectionToken<CvSource>('cv.source', {
  providedIn: 'root',
  factory: () => new StaticCvSource(),
});
