import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BIO_MAX_LENGTH,
  DOMAINS,
  DOMAINS_MAX,
  PROFESSION_TYPES,
  SKILL_MAX_LENGTH,
  SKILLS_MAX,
  SKILLS_REQUIRED,
  fieldErrors,
  profileCompletion,
  profileDetailsSchema,
  type CompletionSection,
} from '@sinc/shared';
import { AppText, Avatar, Button, Chip, ErrorState, FormError, LoadingState, PressableScale, TextField } from '@/components/ui';
import { PhotoSheet } from '@/components/PhotoSheet';
import { UsernameInput } from '@/components/auth/UsernameInput';
import { useSheet } from '@/components/chat/Sheet';
import { fetchProfile, updateProfileDetails, type FullProfile } from '@/features/api';
import { saveUsername } from '@/features/avatar';
import { goBack } from '@/components/HeaderCancel';
import { useUsername } from '@/hooks/useUsername';
import { useDiscardGuard } from '@/hooks/useDiscardGuard';
import { useAuth } from '@/providers/AuthProvider';
import { useToast } from '@/providers/ToastProvider';
import { friendlyError } from '@/lib/errors';
import { contentFrame, fonts, useTheme } from '@/theme';

type Form = {
  name: string;
  headline: string;
  bio: string;
  profession_type: string;
  location_city: string;
  location_state: string;
  location_country: string;
  skills: string[];
  domains: string[];
  portfolio_url: string;
  github_url: string;
  linkedin_url: string;
};

function toForm(p: FullProfile | null): Form {
  return {
    name: p?.name ?? '',
    headline: p?.role && p.role !== 'Member' ? p.role : '',
    bio: p?.bio ?? '',
    profession_type: p?.profession_type ?? '',
    location_city: p?.location_city ?? '',
    location_state: p?.location_state ?? '',
    location_country: p?.location_country ?? '',
    skills: p?.skills ?? [],
    domains: (p?.domains ?? []).filter((d) => DOMAINS.some((x) => x.id === d)),
    portfolio_url: p?.portfolio_url ?? '',
    github_url: p?.github_url ?? '',
    linkedin_url: p?.linkedin_url ?? '',
  };
}

/** One part of the form. Closed, it is a single row with what is filled in, so the page stays short. */
function Section({
  title,
  required = false,
  done,
  hint,
  summary,
  error,
  open,
  onToggle,
  onLayout,
  children,
}: {
  title: string;
  required?: boolean;
  done: boolean;
  hint?: string;
  summary?: string;
  error?: boolean;
  open: boolean;
  onToggle: () => void;
  onLayout: (y: number) => void;
  children: React.ReactNode;
}) {
  const t = useTheme();
  const status = error ? 'Needs attention' : done ? summary || 'Done' : 'Tap to add';
  return (
    <View
      onLayout={(e) => onLayout(e.nativeEvent.layout.y)}
      style={{ borderRadius: t.radius.xl, backgroundColor: t.c.bgCard, borderWidth: 1, borderColor: error ? t.c.danger : t.x.hairline, overflow: 'hidden' }}
    >
      <PressableScale
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${required ? 'required' : 'optional'}. ${status}`}
        accessibilityState={{ expanded: open }}
        bg={t.c.bgCard}
        pressedBg={t.c.bgCardHover}
        scaleTo={1}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], minHeight: 60, paddingHorizontal: t.space[4], paddingVertical: t.space[3] }}
      >
        <Ionicons name={error ? 'alert-circle' : done ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={error ? t.c.danger : done ? t.c.success : t.c.textMuted} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText variant="title3">{title}</AppText>
          {open && !error ? null : (
            <AppText variant="footnote" tone={error ? 'danger' : 'muted'} numberOfLines={1}>
              {status}
            </AppText>
          )}
        </View>
        <View style={{ paddingHorizontal: t.space[2], paddingVertical: 2, borderRadius: t.radius.full, backgroundColor: required ? t.c.brandSurface : t.c.bgSurfaceSecondary }}>
          <AppText variant="caption" style={{ fontFamily: fonts.semibold, color: required ? t.x.accent : t.c.textSecondary }}>
            {required ? 'Required' : 'Optional'}
          </AppText>
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={t.c.textMuted} />
      </PressableScale>
      {open ? (
        <View style={{ gap: t.space[4], paddingHorizontal: t.space[4], paddingBottom: t.space[4] }}>
          {hint ? (
            <AppText variant="footnote" tone="muted">
              {hint}
            </AppText>
          ) : null}
          {children}
        </View>
      ) : null}
    </View>
  );
}

const FIELD_SECTION: [keyof Form, CompletionSection][] = [
  ['name', 'basics'],
  ['headline', 'basics'],
  ['profession_type', 'profession'],
  ['location_city', 'location'],
  ['location_state', 'location'],
  ['location_country', 'location'],
  ['skills', 'skills'],
  ['domains', 'domains'],
  ['bio', 'bio'],
  ['portfolio_url', 'links'],
  ['github_url', 'links'],
  ['linkedin_url', 'links'],
];

/** Adds comma separated skills, skipping repeats and stopping at the limit. */
function mergeSkills(skills: string[], draft: string): string[] {
  const next = [...skills];
  for (const raw of draft.split(',')) {
    const skill = raw.trim().slice(0, SKILL_MAX_LENGTH);
    if (skill && next.length < SKILLS_MAX && !next.some((s) => s.toLowerCase() === skill.toLowerCase())) next.push(skill);
  }
  return next;
}

const completionOf = (form: Form, avatarUrl?: string | null) =>
  profileCompletion({
    name: form.name,
    role: form.headline,
    bio: form.bio,
    avatar_url: avatarUrl,
    profession_type: form.profession_type,
    location_city: form.location_city,
    location_country: form.location_country,
    skills: form.skills,
    domains: form.domains,
    portfolio_url: form.portfolio_url,
    github_url: form.github_url,
    linkedin_url: form.linkedin_url,
  });

export default function EditProfile() {
  const t = useTheme();
  const { section } = useLocalSearchParams<{ section?: CompletionSection }>();
  const { user, refreshProfile } = useAuth();
  const qc = useQueryClient();
  const profile = useQuery({ queryKey: ['profile', user?.id], queryFn: () => fetchProfile(user!.id), enabled: !!user });
  const [form, setForm] = useState<Form | null>(null);
  const [skillDraft, setSkillDraft] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const scroll = useRef<ScrollViewInstance>(null);
  const offsets = useRef<Partial<Record<CompletionSection, number>>>({});
  const scrolled = useRef(false);
  const saved = useRef('');
  const [open, setOpen] = useState<CompletionSection[]>([]);
  const [finished, setFinished] = useState(false);
  const toast = useToast();
  const photoSheet = useSheet<true>();
  const [typedUsername, setTypedUsername] = useState<string | null>(null);
  const username = typedUsername ?? profile.data?.username ?? '';
  const usernameCheck = useUsername(username, profile.data?.username);
  const usernameChanged = profile.data ? username !== profile.data.username : false;

  useEffect(() => {
    if (profile.data === undefined || form !== null) return;
    const loaded = toForm(profile.data);
    saved.current = JSON.stringify(loaded);
    setForm(loaded);
    // Start on the part that was asked for, else the first one still missing.
    const next = completionOf(loaded, profile.data?.avatar_url).steps.find((s) => !s.done && s.key !== 'photo');
    setOpen([(section !== 'photo' && section) || next?.key || 'basics']);
  }, [profile.data, form, section]);

  const dirty = !finished && form !== null && (JSON.stringify(form) !== saved.current || !!skillDraft.trim() || usernameChanged);
  const allowLeave = useDiscardGuard(dirty, { title: 'Discard your changes?', body: 'Your profile will stay as it was.' });

  const at = (key: CompletionSection) => (y: number) => {
    offsets.current[key] = y;
    if (!scrolled.current && section === key) {
      scrolled.current = true;
      setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, y - 12), animated: true }), 250);
    }
  };

  const save = useMutation({
    mutationFn: async (v: Form) => {
      // First, because it can be refused: someone else may have taken it a moment ago.
      if (usernameChanged) await saveUsername(user!.id, username);
      await updateProfileDetails(user!.id, {
        name: v.name.trim(),
        role: v.headline.trim(),
        bio: v.bio.trim() || null,
        profession_type: v.profession_type,
        location_city: v.location_city.trim(),
        location_state: v.location_state.trim() || null,
        location_country: v.location_country.trim(),
        skills: v.skills,
        domains: v.domains,
        portfolio_url: v.portfolio_url.trim() || null,
        github_url: v.github_url.trim() || null,
        linkedin_url: v.linkedin_url.trim() || null,
      });
    },
    onSuccess: async () => {
      await refreshProfile();
      qc.invalidateQueries({ queryKey: ['profile', user!.id] });
      qc.invalidateQueries({ queryKey: ['my-verification', user!.id] });
      setFinished(true);
      allowLeave();
      goBack();
      toast('Profile saved');
    },
  });

  /** On its own, so a member can change it before the required sections are filled in. */
  const saveOnlyUsername = useMutation({
    mutationFn: () => saveUsername(user!.id, username),
    onSuccess: async () => {
      await Promise.all([refreshProfile(), qc.invalidateQueries({ queryKey: ['profile', user!.id] })]);
      setTypedUsername(null);
      toast('Username saved');
    },
    onError: (e) => {
      toast(friendlyError(e), 'error');
      qc.invalidateQueries({ queryKey: ['username-available'] });
    },
  });

  if (profile.isPending || (!form && !profile.isError)) return <LoadingState label="Loading your profile" />;
  if (profile.isError || !form) return <ErrorState message={friendlyError(profile.error)} onRetry={() => profile.refetch()} />;

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => (f ? { ...f, [k]: v } : f));
    if (errors[k]) setErrors(({ [k]: _cleared, ...rest }) => rest);
  };
  const completion = completionOf(form, profile.data?.avatar_url);
  const done = (k: CompletionSection) => completion.steps.find((s) => s.key === k)?.done ?? false;

  const toggle = (k: CompletionSection) => setOpen((o) => (o.includes(k) ? o.filter((x) => x !== k) : [...o, k]));
  const sectionProps = (k: CompletionSection) => ({
    done: done(k),
    open: open.includes(k),
    onToggle: () => toggle(k),
    onLayout: at(k),
    error: FIELD_SECTION.some(([field, key]) => key === k && !!errors[field]) || (k === 'basics' && !!errors.username),
  });

  const addSkill = () => {
    if (!skillDraft.trim()) return;
    set('skills', mergeSkills(form.skills, skillDraft));
    setSkillDraft('');
  };
  const toggleDomain = (id: string) =>
    set('domains', form.domains.includes(id) ? form.domains.filter((d) => d !== id) : form.domains.length >= DOMAINS_MAX ? form.domains : [...form.domains, id]);

  const submit = () => {
    // A skill typed but not added with the button still counts.
    const values = { ...form, skills: mergeSkills(form.skills, skillDraft) };
    setForm(values);
    setSkillDraft('');
    const parsed = profileDetailsSchema.safeParse(values);
    const usernameOk = usernameCheck.state === 'available';
    if (!parsed.success || !usernameOk) {
      const errs: Record<string, string> = parsed.success ? {} : fieldErrors(parsed.error);
      if (!usernameOk) errs.username = usernameCheck.message;
      setErrors(errs);
      const wrong = FIELD_SECTION.filter(([field]) => errs[field]).map(([, key]) => key);
      if (!usernameOk) wrong.unshift('basics');
      setOpen((o) => [...new Set([...o, ...wrong])]);
      // Wait for the opened sections to be laid out, so the position is right.
      if (wrong[0]) setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, (offsets.current[wrong[0]] ?? 0) - 12), animated: true }), 150);
      return;
    }
    setErrors({});
    save.mutate(values);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={{ ...contentFrame, padding: t.space[4], gap: t.space[4], paddingBottom: t.space[12] }}>
        <View style={{ gap: t.space[3], padding: t.space[4], borderRadius: t.radius.xl, backgroundColor: t.c.bgCard, borderWidth: 1, borderColor: t.x.hairline }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
            <PressableScale onPress={() => photoSheet.open(true)} accessibilityRole="button" accessibilityLabel="Change profile photo" hitSlop={4}>
              <Avatar uri={profile.data?.avatar_url} name={form.name || profile.data?.name} size={64} />
              <View style={{ position: 'absolute', right: -2, bottom: -2, width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: t.c.bgCard, backgroundColor: t.c.brand, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="camera" size={13} color="#FFFFFF" />
              </View>
            </PressableScale>
            <View style={{ flex: 1, minWidth: 0 }}>
              <AppText variant="title3" numberOfLines={1}>
                {form.name.trim() || 'Your name'}
              </AppText>
              <AppText variant="footnote" tone="secondary" numberOfLines={1}>
                {form.headline.trim() || 'Your headline'}
              </AppText>
            </View>
            <AppText variant="title2" tone="brand" style={{ fontVariant: ['tabular-nums'] }}>
              {completion.pct}%
            </AppText>
          </View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: t.c.bgSurfaceSecondary, overflow: 'hidden' }}>
            <View style={{ width: `${completion.pct}%`, height: '100%', borderRadius: 3, backgroundColor: t.c.brand }} />
          </View>
          <AppText variant="footnote" tone="muted">
            Fill in one section at a time. Required ones complete your profile; optional ones make it stronger.
          </AppText>
        </View>

        <FormError message={save.isError ? friendlyError(save.error) : Object.keys(errors).length ? 'Some fields need attention. They are marked below.' : null} />

        <Section title="Basics" required summary={[form.name, form.headline].filter(Boolean).join(' · ')} {...sectionProps('basics')}>
          <TextField label="Name" icon="person-outline" value={form.name} onChangeText={(v) => set('name', v)} error={errors.name} autoComplete="name" />
          <UsernameInput
            value={username}
            onChange={(v) => {
              setTypedUsername(v);
              setErrors(({ username: _cleared, ...rest }) => rest);
            }}
            check={usernameCheck}
          />
          {usernameChanged && usernameCheck.state === 'available' ? (
            <Button title="Save username" variant="secondary" loading={saveOnlyUsername.isPending} onPress={() => saveOnlyUsername.mutate()} />
          ) : null}
          <TextField
            label="Headline"
            icon="briefcase-outline"
            value={form.headline}
            onChangeText={(v) => set('headline', v)}
            error={errors.headline}
            placeholder="e.g. Product designer at Kestrel Labs"
            hint="One line about what you do."
          />
        </Section>

        <Section title="Profession" required hint="What best describes you right now?" summary={PROFESSION_TYPES.find((p) => p.id === form.profession_type)?.label} {...sectionProps('profession')}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            {PROFESSION_TYPES.map((p) => (
              <Chip key={p.id} label={p.label} selected={form.profession_type === p.id} onPress={() => set('profession_type', p.id)} />
            ))}
          </View>
          {errors.profession_type ? (
            <AppText variant="footnote" tone="danger">
              {errors.profession_type}
            </AppText>
          ) : null}
        </Section>

        <Section title="Location" required hint="Shown to your followers. You can change who sees it in Settings on the website." summary={[form.location_city, form.location_country].filter(Boolean).join(', ')} {...sectionProps('location')}>
          <TextField label="City" icon="location-outline" value={form.location_city} onChangeText={(v) => set('location_city', v)} error={errors.location_city} autoComplete="postal-address-locality" placeholder="e.g. Chennai" />
          <TextField label="State or region (optional)" value={form.location_state} onChangeText={(v) => set('location_state', v)} error={errors.location_state} autoComplete="postal-address-region" />
          <TextField label="Country" icon="globe-outline" value={form.location_country} onChangeText={(v) => set('location_country', v)} error={errors.location_country} autoComplete="postal-address-country" placeholder="e.g. India" />
        </Section>

        <Section title="Skills & expertise" required hint={`Add at least ${SKILLS_REQUIRED}. Separate several with commas.`} summary={form.skills.join(', ')} {...sectionProps('skills')}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: t.space[2] }}>
            <View style={{ flex: 1 }}>
              <TextField
                label="Add a skill"
                icon="sparkles-outline"
                value={skillDraft}
                onChangeText={setSkillDraft}
                onSubmitEditing={addSkill}
                returnKeyType="done"
                blurOnSubmit={false}
                placeholder="e.g. React Native, Figma"
                maxLength={200}
              />
            </View>
            <Button title="Add" variant="secondary" onPress={addSkill} disabled={!skillDraft.trim()} style={{ marginBottom: 2 }} />
          </View>
          {form.skills.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
              {form.skills.map((s) => (
                <PressableScale
                  key={s}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${s}`}
                  onPress={() => set('skills', form.skills.filter((x) => x !== s))}
                  bg={t.c.bgSurfaceSecondary}
                  pressedBg={t.c.bgCardHover}
                  scaleTo={0.95}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: t.space[3], paddingRight: t.space[3], height: t.touch.min, borderRadius: t.radius.full }}
                >
                  <AppText variant="footnote" tone="secondary">
                    {s}
                  </AppText>
                  <Ionicons name="close" size={14} color={t.c.textMuted} />
                </PressableScale>
              ))}
            </View>
          ) : null}
          <AppText variant="footnote" tone={errors.skills ? 'danger' : 'muted'}>
            {errors.skills ?? `${form.skills.length} of ${SKILLS_MAX}`}
          </AppText>
        </Section>

        <Section title="Domains" required hint={`The communities you care about. Pick 1 to ${DOMAINS_MAX}.`} summary={DOMAINS.filter((d) => form.domains.includes(d.id)).map((d) => d.name).join(', ')} {...sectionProps('domains')}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            {DOMAINS.map((d) => (
              <Chip key={d.id} label={d.name} selected={form.domains.includes(d.id)} onPress={() => toggleDomain(d.id)} />
            ))}
          </View>
          {errors.domains ? (
            <AppText variant="footnote" tone="danger">
              {errors.domains}
            </AppText>
          ) : null}
        </Section>

        <Section title="About you" summary={form.bio} {...sectionProps('bio')}>
          <TextField
            label="Bio"
            value={form.bio}
            onChangeText={(v) => set('bio', v)}
            error={errors.bio}
            multiline
            maxLength={BIO_MAX_LENGTH}
            hint={`${form.bio.length} / ${BIO_MAX_LENGTH}`}
            placeholder="What are you working on, and what would you like to talk about?"
            style={{ minHeight: 110, textAlignVertical: 'top' }}
          />
        </Section>

        <Section title="Portfolio & links" hint="Full links, starting with https://" summary={[form.portfolio_url && 'Website', form.github_url && 'GitHub', form.linkedin_url && 'LinkedIn'].filter(Boolean).join(', ')} {...sectionProps('links')}>
          <TextField label="Portfolio or website" icon="link-outline" value={form.portfolio_url} onChangeText={(v) => set('portfolio_url', v)} error={errors.portfolio_url} autoCapitalize="none" keyboardType="url" autoComplete="url" placeholder="https://" />
          <TextField label="GitHub" icon="logo-github" value={form.github_url} onChangeText={(v) => set('github_url', v)} error={errors.github_url} autoCapitalize="none" keyboardType="url" placeholder="https://github.com/…" />
          <TextField label="LinkedIn" icon="logo-linkedin" value={form.linkedin_url} onChangeText={(v) => set('linkedin_url', v)} error={errors.linkedin_url} autoCapitalize="none" keyboardType="url" placeholder="https://linkedin.com/in/…" />
        </Section>

        <View onLayout={(e) => at('photo')(e.nativeEvent.layout.y)} style={{ flexDirection: 'row', gap: t.space[2], alignItems: 'center', paddingHorizontal: t.space[1] }}>
          <Ionicons name={done('photo') ? 'checkmark-circle' : 'image-outline'} size={18} color={done('photo') ? t.c.success : t.c.textMuted} />
          <AppText variant="footnote" tone="muted" style={{ flex: 1 }}>
            {done('photo') ? 'Your profile photo is set.' : 'A profile photo is optional. It helps people recognise you.'}
          </AppText>
          <Button title={done('photo') ? 'Change' : 'Add photo'} variant="ghost" size="sm" onPress={() => photoSheet.open(true)} />
        </View>

        <Button title="Save profile" size="lg" onPress={submit} loading={save.isPending} />
      </ScrollView>
      <PhotoSheet sheet={photoSheet} hasPhoto={done('photo')} />
    </KeyboardAvoidingView>
  );
}
