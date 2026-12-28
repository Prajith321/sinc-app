import { redirect } from 'next/navigation';

export default function LegalModerationRedirectPage() {
  redirect('/content-moderation-policy');
}
