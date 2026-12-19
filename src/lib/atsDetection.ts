/**
 * Page-based ATS detection that works from the DOM.
 * Can run in the browser context to detect the ATS platform from the page content.
 */

export type ATSPlatform = 'greenhouse' | 'lever' | 'ashby' | 'workable' | 'smartrecruiters' | 'linkedin' | 'generic';

export interface ATSDetectionResult {
  platform: ATSPlatform;
  confidence: number;
  signals: string[];
}

/**
 * Detect ATS platform from the current page DOM.
 * Returns the detected platform with confidence score and signals found.
 */
export function detectATSFromDOM(): ATSDetectionResult {
  const signals: string[] = [];
  let platform: ATSPlatform = 'generic';
  let confidence = 0;

  // Greenhouse detection
  if (document.querySelector('[data-gh-jid], [data-gh-jid]') ||
      document.querySelector('input[name="gh_jid"]') ||
      document.querySelector('meta[name="greenhouse-job-id"]') ||
      document.body.innerHTML.includes('greenhouse.io') ||
      document.body.innerHTML.includes('boards.greenhouse.io') ||
      window.location.hostname.includes('greenhouse.io')) {
    signals.push('greenhouse-dom');
    platform = 'greenhouse';
    confidence = Math.max(confidence, 0.95);
  }

  // Lever detection
  if (document.querySelector('[data-lever-job-id]') ||
      document.querySelector('[data-qa="job-title"]') ||
      document.body.innerHTML.includes('lever.co') ||
      window.location.hostname.includes('lever.co')) {
    signals.push('lever-dom');
    platform = 'lever';
    confidence = Math.max(confidence, 0.95);
  }

  // Ashby detection
  if (document.querySelector('[data-ashby-job-id]') ||
      document.querySelector('[data-ashby-application-id]') ||
      document.body.innerHTML.includes('ashbyhq.com') ||
      window.location.hostname.includes('ashbyhq.com')) {
    signals.push('ashby-dom');
    platform = 'ashby';
    confidence = Math.max(confidence, 0.95);
  }

  // Workable detection
  if (document.querySelector('[data-workable-job-id]') ||
      document.querySelector('[data-ui="job-description"]') ||
      document.body.innerHTML.includes('workable.com') ||
      window.location.hostname.includes('workable.com')) {
    signals.push('workable-dom');
    platform = 'workable';
    confidence = Math.max(confidence, 0.9);
  }

  // SmartRecruiters detection
  if (document.querySelector('[data-smartrecruiters-job-id]') ||
      document.querySelector('[data-qa="job-description"]') ||
      document.body.innerHTML.includes('smartrecruiters.com') ||
      window.location.hostname.includes('smartrecruiters.com')) {
    signals.push('smartrecruiters-dom');
    platform = 'smartrecruiters';
    confidence = Math.max(confidence, 0.9);
  }

  // LinkedIn detection
  if (document.querySelector('[data-tracking-control-name="job-details-topcard"]') ||
      document.querySelector('[data-control-name="jobdetails_topcard"]') ||
      document.body.innerHTML.includes('linkedin.com/jobs') ||
      window.location.hostname.includes('linkedin.com')) {
    signals.push('linkedin-dom');
    platform = 'linkedin';
    confidence = Math.max(confidence, 0.95);
  }

  // Workday detection
  if (document.querySelector('[data-automation-id="jobPosting"]') ||
      document.body.innerHTML.includes('myworkdayjobs.com') ||
      window.location.hostname.includes('workday.com')) {
    signals.push('workday-dom');
    platform = 'generic'; // Not supported for automation
    confidence = Math.max(confidence, 0.8);
  }

  // iCIMS detection
  if (document.querySelector('[data-i18n="job_description"]') ||
      document.body.innerHTML.includes('icims.com') ||
      window.location.hostname.includes('icims.com')) {
    signals.push('icims-dom');
    platform = 'generic'; // Not supported for automation
    confidence = Math.max(confidence, 0.8);
  }

  // Taleo detection
  if (document.body.innerHTML.includes('taleo.net') ||
      window.location.hostname.includes('taleo.net')) {
    signals.push('taleo-dom');
    platform = 'generic'; // Not supported for automation
    confidence = Math.max(confidence, 0.8);
  }

  // SuccessFactors detection
  if (document.body.innerHTML.includes('successfactors.com') ||
      window.location.hostname.includes('successfactors.com')) {
    signals.push('successfactors-dom');
    platform = 'generic'; // Not supported for automation
    confidence = Math.max(confidence, 0.8);
  }

  // Fallback to URL-based detection if no DOM signals found
  if (confidence === 0) {
    const urlPlatform = detectATSFromUrlFallback(window.location.href);
    platform = urlPlatform;
    confidence = 0.3;
    signals.push('url-fallback');
  }

  return { platform, confidence, signals };
}

/**
 * Fallback URL-based ATS detection (from existing logic)
 */
function detectATSFromUrlFallback(url: string): 'greenhouse' | 'lever' | 'ashby' | 'workable' | 'smartrecruiters' | 'linkedin' | 'generic' {
  const u = url.toLowerCase();
  if (u.includes('greenhouse')) return 'greenhouse';
  if (u.includes('lever.co')) return 'lever';
  if (u.includes('ashbyhq')) return 'ashby';
  if (u.includes('workable')) return 'workable';
  if (u.includes('smartrecruiters')) return 'smartrecruiters';
  if (u.includes('linkedin.com/jobs') || u.includes('linkedin.com/jobs/view')) return 'linkedin';
  return 'generic';
}

export function atsLabel(platform: ATSPlatform): string {
  const labels: Record<string, string> = {
    greenhouse: 'Greenhouse',
    lever: 'Lever',
    ashby: 'Ashby',
    workable: 'Workable',
    smartrecruiters: 'SmartRecruiters',
    linkedin: 'LinkedIn',
    generic: 'Custom form'
  };
  return labels[platform] ?? 'Custom form';
}

/**
 * Check if an ATS platform is supported for full automation
 */
export function isATSSupported(platform: ATSPlatform): boolean {
  return ['greenhouse', 'lever', 'ashby', 'linkedin'].includes(platform);
}

/**
 * Get the supported ATS platforms list
 */
export function getSupportedATS(): ATSPlatform[] {
  return ['greenhouse', 'lever', 'ashby', 'linkedin'];
}

/**
 * Check if current page is a supported ATS application page
 */
export function isSupportedATSPage(): boolean {
  const result = detectATSFromDOM();
  return isATSSupported(result.platform);
}

/**
 * Get ATS info for the current page
 */
export function getATSInfo(): { platform: ATSPlatform; label: string; supported: boolean; confidence: number; signals: string[] } {
  const result = detectATSFromDOM();
  return {
    platform: result.platform,
    label: atsLabel(result.platform),
    supported: isATSSupported(result.platform),
    confidence: result.confidence,
    signals: result.signals
  };
}
