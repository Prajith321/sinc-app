import { redirect } from 'next/navigation';

export default function LegalTermsRedirectPage() {
  redirect('/terms-of-service');
}
