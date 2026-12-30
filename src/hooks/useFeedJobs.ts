import { useContext, useMemo } from 'react';
import { useStore } from '../store/useStore';
import { availableJobs } from '../lib/scoring';
import { ApplicationInbox } from './useApplicationInbox';

/** The same eligible, unclaimed vacancies for the feed and document pickers.
 * Search, sorting and temporary filters stay local to the feed page. */
export function useFeedJobs(options: Parameters<typeof availableJobs>[3] = {}) {
  const jobs = useStore(s => s.jobs);
  const profile = useStore(s => s.profile);
  const feedback = useStore(s => s.irrelevantFeedback);
  const settings = useStore(s => s.settings);
  const inbox = useContext(ApplicationInbox);
  const { channel = 'employment', includeClosed = false, includeCountryLimited = false,
    minScore = settings.minScore, includeUnknownRemote = settings.includeUnknownRemote } = options;
  return useMemo(() => inbox.select(availableJobs(jobs, profile, feedback, {
    channel, includeClosed, includeCountryLimited, minScore, includeUnknownRemote
  }), includeClosed), [jobs, profile, feedback, channel, includeClosed, includeCountryLimited, minScore, includeUnknownRemote, inbox]);
}
