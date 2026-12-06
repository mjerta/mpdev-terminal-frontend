/** Public links only: a CV is contactable without publishing private details. */
export interface CvLinks {
  readonly linkedin: string;
  readonly github: string;
  readonly website: string;
}

export interface CvExperience {
  readonly role: string;
  readonly company: string;
  readonly start: string;
  readonly end: string;
  readonly location?: string;
}

export interface CvEducation {
  readonly programme: string;
  readonly school: string;
  readonly start?: string;
  readonly end?: string;
}

export interface CvCertification {
  readonly name: string;
  readonly issuer: string;
  readonly issued: string;
  readonly expires?: string;
}

export interface CvProject {
  readonly name: string;
  readonly start?: string;
  readonly end?: string;
  readonly description: string;
}

/** The structured shape a future backend can return without changing the view. */
export interface CvProfile {
  readonly name: string;
  readonly title: string;
  readonly location: string;
  readonly summary: string;
  readonly links: CvLinks;
  readonly skills: {
    readonly frontend: readonly string[];
    readonly backend: readonly string[];
    readonly devops: readonly string[];
  };
  readonly experience: readonly CvExperience[];
  readonly education: readonly CvEducation[];
  readonly certifications: readonly CvCertification[];
  readonly projects: readonly CvProject[];
  readonly source: {
    readonly kind: string;
    readonly captured: string;
    readonly profile: string;
  };
}

/**
 * Static snapshot of the public profile at linkedin.com/in/maarten-postma.
 *
 * This is deliberately data, not a claim of a live LinkedIn integration. The
 * professional history, education, certificates and project descriptions come
 * from that public profile; the skills also agree with the public NOVI bootcamp
 * announcement and github.com/mjerta. No email address or phone number is
 * included.
 *
 * Captured 2026-12-05. Edit here until a remote CvSource replaces this constant.
 */
export const CURRENT_CV: CvProfile = {
  name: 'Maarten Postma',
  title: 'Full-Stack Developer',
  location: 'Wageningen, Gelderland, Netherlands',
  summary:
    'Full-stack developer working with Java, Spring Boot, Angular and React, with an interest in DevOps, CI/CD and home-lab infrastructure.',
  links: {
    linkedin: 'https://www.linkedin.com/in/maarten-postma',
    github: 'https://github.com/mjerta',
    website: 'https://mpdev.nl',
  },
  skills: {
    frontend: ['HTML', 'CSS', 'JavaScript', 'TypeScript', 'Angular', 'React'],
    backend: ['Java', 'Spring Boot', 'PostgreSQL'],
    devops: ['Docker', 'CI/CD', 'GitHub Actions', 'Kubernetes'],
  },
  experience: [
    {
      role: 'Software Developer',
      company: 'Magic Software Benelux',
      start: '2025-04',
      end: 'present',
    },
    {
      role: 'Magazijnmedewerker',
      company: 'Hapro International Ede B.V.',
      start: '2023-04',
      end: '2024-03',
      location: 'Ede, Netherlands',
    },
    {
      role: 'Supportmedewerkers ICT',
      company: 'BIT B.V.',
      start: '2022-11',
      end: '2023-03',
      location: 'Ede, Netherlands',
    },
    {
      role: 'Magazijnmedewerker',
      company: 'Hapro International Ede B.V.',
      start: '2018-04',
      end: '2022-11',
      location: 'Ede, Netherlands',
    },
    {
      role: 'Magazijnbeheerder',
      company: 'Mowkan',
      start: '2015-01',
      end: '2018-03',
    },
    {
      role: 'Logistiek medewerker',
      company: 'el sauco',
      start: '2016-03',
      end: '2017-08',
      location: 'Wageningen, Netherlands',
    },
    {
      role: 'ICT-medewerker',
      company: 'Danone Research & Innovation',
      start: '2015-04',
      end: '2015-08',
      location: 'Wageningen, Netherlands',
    },
  ],
  education: [
    {
      programme: 'Full-Stack Developer Bootcamp',
      school: 'NOVI Hogeschool',
      start: '2024',
      end: '2024',
    },
    {
      programme: 'MBO ICT-Beheer',
      school: 'ROCA12',
    },
  ],
  certifications: [
    {
      name: 'Certified Junior Angular Developer',
      issuer: 'Certificates.dev',
      issued: '2025-11',
      expires: '2028-11',
    },
    {
      name: 'Introduction to Kubernetes',
      issuer: 'The Linux Foundation',
      issued: '2026-01',
    },
    {
      name: 'ITIL Foundation',
      issuer: 'AXELOS Global Best Practice',
      issued: '2024-04',
      expires: '2027-04',
    },
    {
      name: 'PHP 7 Foundations',
      issuer: 'Studioweb',
      issued: '2024-02',
    },
    {
      name: 'TOTAL: CompTIA A+ Certification (220-1002)',
      issuer: 'Udemy',
      issued: '2022-06',
    },
  ],
  projects: [
    {
      name: 'Home Lab',
      start: '2026-08',
      end: 'present',
      description:
        'A home lab with Adguard DNS, Docker containers and a small Kubernetes cluster running on two Raspberry Pis.',
    },
    {
      name: 'Eindopdracht Full Stack Developer',
      start: '2024-10',
      end: '2024-11',
      description:
        'A restaurant and hotel ordering application with a Java Spring Boot backend and a web frontend.',
    },
    {
      name: 'Dynamic-DNS',
      description:
        'Shell scripts for DNS updates and record management, with Telegram notifications.',
    },
  ],
  source: {
    kind: 'static',
    captured: '2026-12-05',
    profile: 'https://www.linkedin.com/in/maarten-postma',
  },
};
