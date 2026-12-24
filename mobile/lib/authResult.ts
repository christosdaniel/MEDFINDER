// What to do with an answer from login, verify-email or reset-password:
// a session (sign in), a two-step login challenge, or "check your email".
import type { useRouter } from 'expo-router';

type Router = ReturnType<typeof useRouter>;
import type { Patient } from './api';

export type AuthAnswer = {
  token?: string; patient?: Patient;
  needs2fa?: boolean; challenge?: string;
  needsVerification?: boolean; email?: string; sentTo?: string; devOtp?: string;
};

export async function handleAuthAnswer(r: AuthAnswer, router: Router, signIn: (t: string, p: Patient) => Promise<void>) {
  if (r.needs2fa && r.challenge) {
    router.push({ pathname: '/(auth)/two-factor', params: { challenge: r.challenge } });
  } else if (r.needsVerification && r.email) {
    router.push({ pathname: '/(auth)/verify', params: { email: r.email, sentTo: r.sentTo ?? r.email, devOtp: r.devOtp ?? '' } });
  } else if (r.token && r.patient) {
    await signIn(r.token, r.patient);
    router.replace('/(tabs)');
  }
}
