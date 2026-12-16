/**
 * Personalized job matcher & tailored draft builder.
 * Uses ONLY verified facts from the user's confirmed profile.
 */

function flattenSkills(profile) {
  const skillsObj = profile?.skills || {};
  const list = [];
  for (const vals of Object.values(skillsObj)) {
    if (Array.isArray(vals)) {
      for (const v of vals) list.push(String(v).trim());
    }
  }
  return list;
}

function normalizeToken(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\.js\b/g, '')
    .replace(/[^a-z0-9+#/]+/g, ' ')
    .trim();
}

export function evaluateJobMatch(job, profile) {
  const profileSkills = flattenSkills(profile);
  const preferredLocs = (profile?.preferredLocations || ['Remote', 'Bengaluru']).map((l) => l.toLowerCase());
  const gradYear = String(profile?.graduation || '2027');

  const haystack = [
    job.role,
    job.location,
    job.workArrangement,
    job.descriptionExcerpt,
    ...(job.keyRequirements || []),
  ]
    .join(' ')
    .toLowerCase();

  // 1. Location fit (30 points)
  let locationPts = 0;
  const locStr = `${job.location || ''} ${job.workArrangement || ''}`.toLowerCase();
  const isRemoteIndia =
    (locStr.includes('remote') || locStr.includes('work from home')) &&
    !locStr.includes('us only') &&
    !locStr.includes('usa only') &&
    !locStr.includes('uk only');
  const isBengaluru = locStr.includes('bengaluru') || locStr.includes('bangalore');
  const isUnclear = job.locationType === 'unclear' || locStr.includes('nagpur') && !isRemoteIndia;

  if (isUnclear) {
    locationPts = 0;
  } else if (
    (isRemoteIndia && preferredLocs.some((p) => p.includes('remote'))) ||
    (isBengaluru && preferredLocs.some((p) => p.includes('bengaluru') || p.includes('bangalore')))
  ) {
    locationPts = 30;
  } else if (isRemoteIndia || isBengaluru) {
    locationPts = 25;
  }

  // 2. Eligibility for 2027 student / fresher / entry-level (25 points)
  let eligibilityPts = 15;
  const isInternOrFresher =
    haystack.includes('intern') ||
    haystack.includes('fresher') ||
    haystack.includes('student') ||
    haystack.includes('graduate') ||
    haystack.includes(gradYear);
  const requiresSeniorExp = /\b([3-9]|1\d)\+?\s*years?\b/i.test(haystack);
  const requiresImmediate = haystack.includes('immediate joiner');

  if (requiresSeniorExp) {
    eligibilityPts = 0;
  } else if (isInternOrFresher && !requiresImmediate) {
    eligibilityPts = 25;
  } else if (isInternOrFresher && requiresImmediate) {
    eligibilityPts = 14;
  } else if (/\b0\s*[-–to]+\s*[12]\s*years?\b/i.test(haystack)) {
    eligibilityPts = 20;
  }

  // 3. Technical skills match (25 points)
  const matchedSkills = [];
  const reqs = Array.isArray(job.keyRequirements) ? job.keyRequirements : [];
  const reqText = reqs.join(' ').toLowerCase();

  for (const skill of profileSkills) {
    const norm = normalizeToken(skill);
    if (!norm || norm.length < 2) continue;
    if (haystack.includes(norm) || reqText.includes(norm)) {
      matchedSkills.push(skill);
    }
  }

  // Check common gaps explicitly
  const knownNonResumeTech = [
    'TypeScript',
    'Django',
    'Java',
    'Core Java',
    'AWS',
    'Docker',
    'Kubernetes',
    'GraphQL',
    'Vue.js',
    'Angular',
    'RAG',
    'Vector DBs',
    'Voice AI',
    'FastAPI',
    'Jenkins',
    'Ruby',
    'Go',
    'Scala',
  ];
  const missingKeywords = [];
  for (const tech of knownNonResumeTech) {
    const tLow = tech.toLowerCase();
    const onResume = profileSkills.some((s) => normalizeToken(s) === normalizeToken(tech));
    if (!onResume && (haystack.includes(tLow) || reqText.includes(tLow))) {
      missingKeywords.push(tech);
    }
  }

  let skillsPts = 8;
  if (matchedSkills.length >= 5) skillsPts = 25;
  else if (matchedSkills.length >= 3) skillsPts = 21;
  else if (matchedSkills.length >= 2) skillsPts = 17;
  else if (matchedSkills.length >= 1) skillsPts = 13;

  if (missingKeywords.length >= 3) {
    skillsPts = Math.max(5, skillsPts - 8);
  } else if (missingKeywords.length >= 1) {
    skillsPts = Math.max(8, skillsPts - 3);
  }

  // 4. Projects & Internship relevance (20 points)
  const matchedProjects = [];
  const expText = (profile?.experience || []).map((e) => `${e.role} ${e.bullets.join(' ')}`).join(' ').toLowerCase();
  const projList = profile?.projects || [];

  const isAiRole = haystack.includes('ai') || haystack.includes('ml') || haystack.includes('machine learning') || haystack.includes('recommender');
  const isWebRole = haystack.includes('frontend') || haystack.includes('react') || haystack.includes('next') || haystack.includes('full stack') || haystack.includes('mern') || haystack.includes('software');

  let projectPts = 8;
  if (isAiRole && (expText.includes('neural') || expText.includes('recommender') || haystack.includes('python'))) {
    matchedProjects.push('AI Research Intern – Recommender Systems (ZHCET, AMU)');
    projectPts += 7;
  }
  for (const proj of projList) {
    const pText = `${proj.name} ${(proj.stack || []).join(' ')}`.toLowerCase();
    if (
      (isWebRole && (pText.includes('react') || pText.includes('next') || pText.includes('mern'))) ||
      (isAiRole && pText.includes('hugging face'))
    ) {
      matchedProjects.push(proj.name);
      projectPts += 5;
    }
  }
  projectPts = Math.min(20, projectPts);

  const totalScore = locationPts === 0 ? 0 : Math.min(100, locationPts + eligibilityPts + skillsPts + projectPts);

  const explanation =
    locationPts === 0
      ? 'Excluded/0 for location fit: role is outside Bengaluru/Remote India or location is unclear.'
      : `Location (${locationPts}/30) + Eligibility (${eligibilityPts}/25) + Skills (${skillsPts}/25: ${
          matchedSkills.slice(0, 4).join(', ') || 'general CS'
        }) + Projects/Exp (${projectPts}/20).`;

  return {
    matchScore: totalScore,
    scoreBreakdown: {
      location: locationPts,
      eligibility: eligibilityPts,
      skills: skillsPts,
      projects: projectPts,
    },
    matchEvidence: {
      matchedSkills: [...new Set(matchedSkills)],
      matchedProjects: [...new Set(matchedProjects)],
      missingKeywords: [...new Set(missingKeywords)],
      explanation,
    },
    resumeGaps:
      missingKeywords.length > 0
        ? `Missing from resume: ${missingKeywords.join(', ')}`
        : job.resumeGaps || 'No major skill gaps identified',
  };
}

export function buildTailoredDraft(job, profile, evaluation) {
  const name = profile?.name || 'Munaaf Nadeem Qazi';
  const degree = profile?.degree || 'B.Tech in Computer Science and Engineering';
  const university = profile?.university || 'Integral University, Lucknow';
  const grad = profile?.graduation || '2027';
  const cgpa = profile?.cgpa || '8.1';
  const email = profile?.email || '';
  const phone = profile?.phone || '';
  const linkedin = profile?.linkedin || '';
  const github = profile?.github || '';

  const matched = evaluation?.matchEvidence?.matchedSkills || [];
  const missing = evaluation?.matchEvidence?.missingKeywords || [];
  const projects = evaluation?.matchEvidence?.matchedProjects || [];

  const isAi = `${job.role} ${job.mainFit}`.toLowerCase().includes('ai') || `${job.role}`.toLowerCase().includes('ml');

  const tailoredSummary = isAi
    ? `${degree} student (${grad} batch, ${cgpa} CGPA) with Python, machine learning, deep learning, and full-stack web experience. Implemented neural collaborative filtering models (GMF, MLP, NeuMF) during an AI Research Internship at ZHCET, AMU, and integrated the Hugging Face API for an AI chatbot in MindEase.`
    : `${degree} student (${grad} batch, ${cgpa} CGPA) with hands-on experience building responsive web applications using React.js, Next.js, JavaScript, Node.js, Express.js, MongoDB, and Tailwind CSS across projects including Locked-In and MindEase.`;

  const skillsEntries = Object.entries(profile?.skills || {});
  const sortedEntries = [...skillsEntries].sort(([a], [b]) => {
    const priority = isAi ? ['AI/ML', 'Languages', 'Backend', 'Frontend'] : ['Frontend', 'Backend', 'Languages', 'AI/ML'];
    const ia = priority.indexOf(a);
    const ib = priority.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  const reorderedSkills = sortedEntries.map(([k, v]) => `${k}: ${(v || []).join(', ')}`).join('\n');

  const coverNote = `Hi ${job.company} team,

I am a ${degree} student (${grad} batch, ${cgpa} CGPA) at ${university}, applying for the ${job.role} position.

${
  projects.length > 0
    ? `My relevant work includes ${projects.join(' and ')}, where I worked with ${matched.slice(0, 5).join(', ') || 'modern software engineering tools'}.`
    : `My technical background includes ${matched.slice(0, 5).join(', ') || 'Python, JavaScript, React.js, Next.js, Node.js, and Machine Learning'}.`
}

I would welcome the opportunity to contribute to ${job.company} and learn with your engineering team.

Best regards,
${name}
${[email, phone].filter(Boolean).join(' | ')}
${[linkedin, github].filter(Boolean).join(' | ')}`;

  return {
    recruiter: job.draft?.recruiter || 'None named in posting',
    missingKeywords:
      missing.length > 0
        ? `Missing from resume (do not fabricate): ${missing.join(', ')}. Matched: ${matched.join(', ') || 'core fundamentals'}.`
        : `Matched resume skills: ${matched.join(', ') || 'core fundamentals'}.`,
    tailoredSummary,
    reorderedSkills,
    coverNote,
  };
}
