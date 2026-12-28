import React from 'react';
import Link from 'next/link';

export default function CommunityGuidelinesContent() {
  return (
    <>
      <p>
        SINC is a professional community for people aged 18 and over. These Community Guidelines apply to all profiles, posts, comments,
        stories, direct messages, and domain channels.
      </p>

      <h2>1. Respectful professional interaction</h2>
      <p>
        Engage constructively. Disagreements on ideas or work are welcome; personal attacks, abuse, and targeted harassment are not.
      </p>

      <h2>2. Harassment, hate, threats, and discrimination</h2>
      <p>
        Do not post content that promotes violence, incites hatred, discriminates against individuals or groups, or threatens, stalks, or
        intimidates anyone.
      </p>

      <h2>3. Spam, fraud, impersonation, and scams</h2>
      <p>
        Do not impersonate another person or organization, run financial scams, distribute spam or malware, or use automated tools to abuse
        the platform. Do not publish deceptive synthetically generated media (deepfakes) or non-consensual intimate imagery.
      </p>

      <h2>4. Intellectual property</h2>
      <p>
        Only share content you have the right to share. Respect copyright, trademarks, and other intellectual property rights.
      </p>

      <h2>5. Privacy and personal information</h2>
      <p>
        Do not share another person&rsquo;s private or confidential information (such as phone numbers, addresses, or private messages) without
        their permission.
      </p>

      <h2>6. Zero tolerance for child sexual abuse and exploitation</h2>
      <p>
        SINC has zero tolerance for child sexual abuse and exploitation (CSAE) or child sexual abuse material (CSAM). See our{' '}
        <Link href="/legal/child-safety">Child Safety Standards</Link>.
      </p>

      <h2>7. Reporting and enforcement</h2>
      <p>
        You can report content or accounts in the app or by emailing <a href="mailto:contact@sincommunity.in">contact@sincommunity.in</a>. We
        may remove violating content or suspend accounts. See our{' '}
        <Link href="/legal/moderation">Content Moderation, Reporting &amp; Appeals Policy</Link>.
      </p>
    </>
  );
}
