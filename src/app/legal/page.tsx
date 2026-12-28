import { redirect } from 'next/navigation';

export default function LegalIndexRedirectPage() {
  redirect('/privacy-policy');
}
