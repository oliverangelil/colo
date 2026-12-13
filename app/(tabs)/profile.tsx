import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
} from 'react-native';

import { Text, View } from '@/components/Themed';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import {
  DEFAULT_SECOND_DEGREE_VISIBILITY,
  type SecondDegreeVisibility,
} from '@/types/colo';

type FieldKey = keyof SecondDegreeVisibility;

function FieldHeader({
  label,
  fieldKey,
  visibility,
  onToggle,
}: {
  label: string;
  fieldKey: FieldKey;
  visibility: SecondDegreeVisibility;
  onToggle: (key: FieldKey, value: boolean) => void;
}) {
  const isPublicToSecond = visibility[fieldKey];
  return (
    <View style={styles.fieldHeader}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.toggleWrap}>
        <Text style={styles.toggleLabel}>
          {isPublicToSecond ? '2nd-deg visible' : '1st-deg only'}
        </Text>
        <Switch
          value={isPublicToSecond}
          onValueChange={(val) => onToggle(fieldKey, val)}
          trackColor={{ false: '#cbd5e1', true: '#93c5fd' }}
          thumbColor={isPublicToSecond ? '#2563eb' : '#64748b'}
        />
      </View>
    </View>
  );
}

export default function ProfileScreen() {
  const { user, profile, refreshProfile, signOut } = useAuth();

  const [fullName, setFullName] = useState('');
  const [headline, setHeadline] = useState('');
  const [job, setJob] = useState('');
  const [city, setCity] = useState('');
  const [nationality, setNationality] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [hobbiesText, setHobbiesText] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [bio, setBio] = useState('');
  const [visibility, setVisibility] = useState<SecondDegreeVisibility>(
    DEFAULT_SECOND_DEGREE_VISIBILITY
  );

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    if (profile) {
      setFullName(profile.full_name ?? '');
      setHeadline(profile.headline ?? '');
      setJob(profile.job ?? '');
      setCity(profile.city ?? '');
      setNationality(profile.nationality ?? '');
      setSkillsText((profile.skills ?? []).join(', '));
      setHobbiesText((profile.hobbies ?? []).join(', '));
      setTagsText((profile.tags ?? []).join(', '));
      setBio(profile.bio ?? '');
      setVisibility({
        ...DEFAULT_SECOND_DEGREE_VISIBILITY,
        ...(profile.second_degree_visibility ?? {}),
      });
    }
  }, [profile]);

  const handleToggle = (key: FieldKey, value: boolean) => {
    setVisibility((prev) => ({ ...prev, [key]: value }));
  };

  const parseList = (raw: string) =>
    raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

  const handleSave = async () => {
    if (!user) {
      setFeedback({ text: 'Not signed in. Please sign in again.', isError: true });
      return;
    }
    setSaving(true);
    setFeedback(null);

    try {
      const { data, error } = await supabase
        .from('profiles')
        .update({
          full_name: fullName.trim(),
          headline: headline.trim(),
          job: job.trim(),
          city: city.trim(),
          nationality: nationality.trim(),
          skills: parseList(skillsText),
          hobbies: parseList(hobbiesText),
          tags: parseList(tagsText),
          bio: bio.trim(),
          second_degree_visibility: visibility,
        })
        .eq('id', user.id)
        .select('id');

      if (error) {
        setFeedback({ text: `Error: ${error.message}`, isError: true });
      } else if (!data || data.length === 0) {
        setFeedback({
          text: 'Profile row not found in Supabase. Did you run the migrations?',
          isError: true,
        });
      } else {
        await refreshProfile();
        setFeedback({ text: 'Profile saved.', isError: false });
      }
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Failed to save profile.',
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled">
      <Text style={styles.sectionTitle}>Identity (1st-degree only)</Text>
      <Text style={styles.hint}>
        Your name is always hidden from 2nd-degree connections until you meet in
        person.
      </Text>

      <Text style={styles.label}>Full Name</Text>
      <TextInput
        style={styles.input}
        value={fullName}
        onChangeText={setFullName}
        placeholder="Your name"
        placeholderTextColor="#888"
      />

      <Text style={styles.sectionTitle}>Attributes & Privacy</Text>
      <Text style={styles.hint}>
        Toggle each field to choose whether 2nd-degree connections can see it,
        or restrict it to 1st-degree connections only.
      </Text>

      <FieldHeader
        label="Headline"
        fieldKey="headline"
        visibility={visibility}
        onToggle={handleToggle}
      />
      <TextInput
        style={styles.input}
        value={headline}
        onChangeText={setHeadline}
        placeholder="e.g. Climate founder & ML engineer"
        placeholderTextColor="#888"
      />

      <FieldHeader
        label="Job / Role"
        fieldKey="job"
        visibility={visibility}
        onToggle={handleToggle}
      />
      <TextInput
        style={styles.input}
        value={job}
        onChangeText={setJob}
        placeholder="e.g. Staff Engineer at Acme"
        placeholderTextColor="#888"
      />

      <FieldHeader
        label="City"
        fieldKey="city"
        visibility={visibility}
        onToggle={handleToggle}
      />
      <TextInput
        style={styles.input}
        value={city}
        onChangeText={setCity}
        placeholder="e.g. Stockholm"
        placeholderTextColor="#888"
      />

      <FieldHeader
        label="Nationality (optional)"
        fieldKey="nationality"
        visibility={visibility}
        onToggle={handleToggle}
      />
      <TextInput
        style={styles.input}
        value={nationality}
        onChangeText={setNationality}
        placeholder="e.g. Swedish"
        placeholderTextColor="#888"
      />

      <FieldHeader
        label="Skills (comma-separated)"
        fieldKey="skills"
        visibility={visibility}
        onToggle={handleToggle}
      />
      <TextInput
        style={styles.input}
        value={skillsText}
        onChangeText={setSkillsText}
        placeholder="e.g. TypeScript, biotech, fundraising"
        placeholderTextColor="#888"
      />

      <FieldHeader
        label="Hobbies (comma-separated)"
        fieldKey="hobbies"
        visibility={visibility}
        onToggle={handleToggle}
      />
      <TextInput
        style={styles.input}
        value={hobbiesText}
        onChangeText={setHobbiesText}
        placeholder="e.g. cold plunge, climbing, espresso"
        placeholderTextColor="#888"
      />

      <FieldHeader
        label="Tags / Interests (comma-separated)"
        fieldKey="tags"
        visibility={visibility}
        onToggle={handleToggle}
      />
      <TextInput
        style={styles.input}
        value={tagsText}
        onChangeText={setTagsText}
        placeholder="e.g. AI, angel, design"
        placeholderTextColor="#888"
      />

      <FieldHeader
        label="Short Bio"
        fieldKey="bio"
        visibility={visibility}
        onToggle={handleToggle}
      />
      <TextInput
        style={[styles.input, styles.multiline]}
        value={bio}
        onChangeText={setBio}
        placeholder="What are you working on or curious about?"
        placeholderTextColor="#888"
        multiline
        numberOfLines={3}
      />

      {feedback ? (
        <Text
          style={[
            styles.feedback,
            feedback.isError && styles.feedbackError,
          ]}>
          {feedback.text}
        </Text>
      ) : null}

      <Pressable
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.saveBtn,
          (saving || pressed) && styles.disabled,
        ]}
        onPress={handleSave}
        disabled={saving}>
        {saving ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.saveBtnText}>Save Profile</Text>
        )}
      </Pressable>

      <View style={styles.divider} />

      <Text style={styles.emailText}>Signed in as {user?.email}</Text>
      <Pressable
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.signOutBtn,
          pressed && styles.disabled,
        ]}
        onPress={signOut}>
        <Text style={styles.signOutText}>Sign Out</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  container: {
    padding: 20,
    paddingBottom: 48,
    gap: 8,
    maxWidth: 520,
    width: '100%',
    alignSelf: 'center',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 10,
  },
  hint: {
    fontSize: 13,
    opacity: 0.65,
    marginBottom: 4,
  },
  fieldHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
    backgroundColor: 'transparent',
  },
  toggleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'transparent',
  },
  toggleLabel: {
    fontSize: 11,
    opacity: 0.65,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    opacity: 0.85,
  },
  input: {
    borderWidth: 1,
    borderColor: '#44444433',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#111',
    backgroundColor: '#f7f7f8',
  },
  multiline: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  feedback: {
    fontSize: 14,
    color: '#16a34a',
    marginTop: 4,
  },
  feedbackError: {
    color: '#dc2626',
  },
  saveBtn: {
    backgroundColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 8,
  },
  disabled: { opacity: 0.6 },
  saveBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  divider: {
    height: 1,
    backgroundColor: '#88888833',
    marginVertical: 16,
  },
  emailText: {
    fontSize: 13,
    opacity: 0.6,
    textAlign: 'center',
  },
  signOutBtn: {
    borderWidth: 1,
    borderColor: '#dc2626',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 4,
  },
  signOutText: {
    color: '#dc2626',
    fontSize: 15,
    fontWeight: '600',
  },
});
