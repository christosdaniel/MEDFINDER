// Browser notifications for the patient web app. Filled in with Web Push in the next step;
// until then the web app reports notifications as unavailable.
import type { PushStatus } from './push';

export const webPush = {
  status: async (): Promise<PushStatus> => 'unsupported',
  turnOn: async (_base: string): Promise<PushStatus> => 'unsupported',
  turnOff: async (_base: string): Promise<void> => {},
};
