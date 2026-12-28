import React from 'react';
import Link from 'next/link';

export default function PrivacyContent() {
  return (
    <>
      <p>
        This Privacy Policy explains what personal information SINC (&ldquo;we&rdquo;, &ldquo;us&rdquo;), currently operated as a
        community/group by <strong>[Legal operator name]</strong>, collects when you use the SINC website and the SINC mobile applications for
        Android and iOS, how we use and protect it, and what choices you have.
      </p>

      <h2>1. Information you give us</h2>
      <ul>
        <li>
          <strong>Account and consent:</strong> your name, email address, and password. Passwords are stored only as a salted hash by our
          authentication provider (Supabase Auth). We also record the timestamp when you confirm that you are 18 or older and agree to our{' '}
          <Link href="/legal/terms">Terms of Service</Link> and this Privacy Policy. You cannot currently change your account email address
          directly in-app.
        </li>
        <li>
          <strong>Profile and portfolio:</strong> information you choose to add, such as a headline, bio, profile photo, skills, domains,
          experience, education, projects, certifications, achievements, and external links.
        </li>
        <li>
          <strong>User-generated content:</strong> posts, comments, likes, saved posts, post shares, stories (updates), and messages you send in
          direct conversations or domain channels, along with media or file attachments you upload.
        </li>
        <li>
          <strong>Private details (optional):</strong> phone number, date of birth, gender, and detailed address fields if you choose to enter
          them. These are stored in a private table accessible only to you, except your city, state, country, and place name, which you can
          choose in Settings to show to everyone (on public profiles), to accepted followers, or only to yourself.
        </li>
        <li>
          <strong>Verification and safety records:</strong> your requests for the verified badge, answers you send us about them and our
          decisions, content reports you file, or grievances you send to us. If you ask for the badge, or switch on that a request is sent when
          your profile is complete, the SINC team reviews your name, photo, headline, bio, profession, skills, domains and links, even if your
          profile is private. They see that you filled in a location, not where it is.
        </li>
      </ul>

      <h2>2. Information collected automatically</h2>
      <ul>
        <li>
          <strong>Session and device storage:</strong> authentication tokens and essential app state stored in browser{' '}
          <code>localStorage</code> and <code>sessionStorage</code> on the web, and in encrypted device storage (<code>expo-secure-store</code>)
          on mobile. See our <Link href="/legal/device-storage">Cookies &amp; Device Storage Notice</Link>.
        </li>
        <li>
          <strong>Web push notifications:</strong> on the web, if you enable push notifications, we store your browser push subscription
          (endpoint, public keys, and user agent) so we can deliver notifications. Mobile push notifications are not currently implemented.
        </li>
        <li>
          <strong>Approximate location lookup (web):</strong> only if you explicitly choose &ldquo;use my location&rdquo; when editing your
          profile on the web, your browser requests your coordinates and sends them to OpenStreetMap Nominatim to suggest an address.
        </li>
      </ul>
      <p>SINC does not use advertising trackers, third-party analytics SDKs, or advertising cookies, and does not sell your personal information.</p>

      <h2>3. Who can see your information</h2>
      <ul>
        <li>
          <strong>Public vs. private profiles:</strong> core profile details and posts are visible to signed-in members (excluding blocked
          accounts), or only to accepted followers if you set your profile to private. Structured resume/portfolio sections (projects,
          experience, education, certifications, and achievements) on public profiles may also be viewed without signing in.
        </li>
        <li>
          <strong>Post media:</strong> images and videos attached to posts are currently served from a public storage bucket; anyone with a
          direct media URL can access the file.
        </li>
        <li>
          <strong>Stories (updates):</strong> visible for 24 hours to members who can view your profile, never to blocked members. Story media
          is stored in a private bucket and served via short-lived signed URLs. Story authors can see who viewed their story.
        </li>
        <li>
          <strong>Direct messages &amp; attachments:</strong> visible only to participants of the conversation. Chat attachments are stored in a
          private bucket.
        </li>
        <li>
          <strong>Domain channels:</strong> visible to signed-in members who have not blocked or been blocked by the author.
        </li>
        <li>
          <strong>Private details &amp; saved posts:</strong> visible only to you.
        </li>
      </ul>

      <h2>4. Service providers</h2>
      <ul>
        <li><strong>Supabase:</strong> database, authentication, file storage, realtime messaging, and edge functions.</li>
        <li><strong>Vercel:</strong> website hosting.</li>
        <li><strong>Google:</strong> only if you choose &ldquo;Continue with Google&rdquo; to sign in on the web.</li>
        <li><strong>OpenStreetMap Nominatim:</strong> optional address lookup on the web when you choose &ldquo;use my location&rdquo;.</li>
      </ul>

      <h2>5. Retention and account deletion</h2>
      <p>
        We retain your information while your account is active. Expired stories are purged automatically on an hourly schedule unless an open
        report about them is under review. You can delete your account at any time in Settings; see our{' '}
        <Link href="/legal/data-deletion">Data Deletion &amp; Retention Policy</Link> for full details on what is deleted immediately and what
        anonymized or system records remain.
      </p>

      <h2>6. Your rights and choices</h2>
      <p>
        Subject to applicable law (including the Digital Personal Data Protection Act, 2023 as its provisions come into force), you may request
        access to, correction of, or deletion of your personal data, or raise a grievance by contacting us at{' '}
        <a href="mailto:contact@sincommunity.in">contact@sincommunity.in</a>. See our{' '}
        <Link href="/legal/grievance">Grievance Redressal &amp; Contact</Link> page.
      </p>

      <h2>7. Children</h2>
      <p>SINC is intended only for individuals aged 18 and over. We do not knowingly collect personal information from anyone under 18.</p>

      <h2>8. Contact</h2>
      <p>
        <strong>[Legal operator name]</strong> (SINC community/group), [Correspondence / registered address]. Email:{' '}
        <a href="mailto:contact@sincommunity.in">contact@sincommunity.in</a>.
      </p>
    </>
  );
}
