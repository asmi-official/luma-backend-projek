import { chatWithSource, type ChatMessage, type ChatOptions } from '../../clients/middleware-ai';
import { withBusinessMiddleware } from './service';
import { countTrialUsed, incrementTrial } from './repository';
import type { Requester, TrialColumn } from './types';

/** Berapa kali tiap fitur boleh dijawab 9Router bawaan Luma sebelum usaha harus memakai akun AI-nya sendiri */
export const TRIAL_LIMIT = 20;

type TrialOptions = Omit<ChatOptions, 'source'> & {
  trial: TrialColumn;
  /** false untuk pekerjaan tambahan yang bukan permintaan user, mis. meringkas obrolan lama */
  counted?: boolean;
};

/**
 * Bertanya ke AI atas nama sebuah usaha. Akun AI milik usaha dipakai lebih dulu dan tidak mengurangi jatah; 9Router
 * bawaan Luma hanya menjawab selama jatah cobanya masih ada.
 */
export const askBusinessAI = (
  owner_id: string,
  requester: Requester,
  messages: ChatMessage[],
  { trial, counted = true, ...options }: TrialOptions
): Promise<string> =>
  withBusinessMiddleware(owner_id, requester, async (auth) => {
    const used = await countTrialUsed(owner_id, trial);
    const { text, byAccount } = await chatWithSource(auth, messages, {
      ...options,
      source: used < TRIAL_LIMIT ? 'account-first' : 'account-only',
    });
    if (counted && !byAccount) await incrementTrial(owner_id, trial);
    return text;
  });
