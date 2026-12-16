import { PDFParse } from 'pdf-parse';
import mammoth from 'mammoth';

const SKILL_CATALOG = {
  Languages: ['Python', 'JavaScript', 'TypeScript', 'C++', 'C/C++', 'C', 'Java', 'SQL', 'Go', 'Ruby', 'Rust'],
  Frontend: ['React.js', 'React', 'Next.js', 'HTML5', 'HTML', 'CSS3', 'CSS', 'Tailwind CSS', 'Vue.js', 'Angular', 'Redux'],
  Backend: ['Node.js', 'Express.js', 'REST APIs', 'FastAPI', 'Django', 'Flask', 'Spring Boot', 'GraphQL'],
  Database: ['MongoDB', 'PostgreSQL', 'MySQL', 'SQLite', 'Redis'],
  'AI/ML': [
    'Machine learning',
    'Deep learning',
    'Neural networks',
    'Neural collaborative filtering',
    'Model evaluation',
    'PyTorch',
    'TensorFlow',
    'Scikit-learn',
    'Hugging Face',
    'NLP',
    'LLMs',
    'RAG',
  ],
  Tools: ['Git', 'GitHub', 'VS Code', 'Docker', 'Kubernetes', 'AWS', 'Vercel', 'Postman'],
};

export async function extractResumeText(buffer, originalName, mimeType) {
  const lower = String(originalName || '').toLowerCase();

  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      const text = typeof result === 'string' ? result : result?.text || '';
      const cleaned = text.replace(/\s+/g, ' ').trim();
      if (cleaned.length < 40) {
        const err = new Error(
          'This PDF appears to be scanned or image-based (almost no selectable text found). Please upload a text-based PDF or DOCX, or enter your profile details manually.'
        );
        err.code = 'SCANNED_PDF';
        throw err;
      }
      return text;
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  if (
    lower.endsWith('.docx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.extractRawText({ buffer });
    const text = result?.value || '';
    if (text.replace(/\s+/g, ' ').trim().length < 40) {
      const err = new Error('The DOCX file appears to be empty or unreadable. Please enter your profile details manually.');
      err.code = 'EMPTY_DOCX';
      throw err;
    }
    return text;
  }

  const err = new Error('Unsupported file type. Please upload a PDF or DOCX file.');
  err.code = 'UNSUPPORTED_TYPE';
  throw err;
}

export function parseProfileFromResumeText(rawText, existingProfile = {}) {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const flat = rawText.replace(/\s+/g, ' ');
  const flatLower = flat.toLowerCase();

  const emailMatch = flat.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = flat.match(/(?:\+91[-\s]?)?[6-9]\d{9}/);
  const linkedinMatch = flat.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+/i);
  const githubMatch = flat.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[a-zA-Z0-9_-]+/i);
  const cgpaMatch = flat.match(/(?:cgpa|gpa)\s*[:\-]?\s*(\d\.\d{1,2})/i);
  const gradMatch = flat.match(/\b(202[4-9])\b/);

  const detectedSkills = {};
  for (const [category, candidates] of Object.entries(SKILL_CATALOG)) {
    const found = [];
    for (const skill of candidates) {
      const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
      if (re.test(flatLower)) {
        found.push(skill);
      }
    }
    if (found.length > 0) {
      detectedSkills[category] = [...new Set(found)];
    }
  }

  const guessedName =
    lines[0] && lines[0].length <= 50 && !lines[0].includes('@')
      ? lines[0]
      : existingProfile.name || 'Candidate';

  return {
    ...existingProfile,
    name: guessedName,
    email: emailMatch ? emailMatch[0] : existingProfile.email || '',
    phone: phoneMatch ? phoneMatch[0] : existingProfile.phone || '',
    linkedin: linkedinMatch
      ? linkedinMatch[0].startsWith('http')
        ? linkedinMatch[0]
        : `https://${linkedinMatch[0]}`
      : existingProfile.linkedin || '',
    github: githubMatch
      ? githubMatch[0].startsWith('http')
        ? githubMatch[0]
        : `https://${githubMatch[0]}`
      : existingProfile.github || '',
    cgpa: cgpaMatch ? cgpaMatch[1] : existingProfile.cgpa || '',
    graduation: gradMatch ? gradMatch[1] : existingProfile.graduation || '2027',
    skills: Object.keys(detectedSkills).length > 0 ? detectedSkills : existingProfile.skills || {},
    preferredLocations: existingProfile.preferredLocations || ['Remote (India)', 'Bengaluru, Karnataka'],
  };
}
