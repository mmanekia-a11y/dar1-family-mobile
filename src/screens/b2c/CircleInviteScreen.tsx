import React, { useState, useCallback, useMemo } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    ActivityIndicator,
    Share,
    SafeAreaView,
    Switch,
} from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { inviteMember } from '../../utils/circleApi';
import { formatPhoneNumber, toE164, isCompletePhoneNumber } from '../../utils/phoneUtils';
import type { RootStackParamList } from '../../../App';

type Props = NativeStackScreenProps<RootStackParamList, 'CircleInvite'>;

export default function CircleInviteScreen({ navigation }: Props) {
    const { colors } = useTheme();
    const { activeMembership } = useAuth();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const currentUserIsAdmin = activeMembership?.roles?.includes('org_admin') ?? false;

    const [phone, setPhone] = useState(formatPhoneNumber(''));
    const [email, setEmail] = useState('');
    const DISCLOSURE_OPTIONS = ['Family', 'Friend', 'Other'] as const;
    type DisclosureOption = typeof DISCLOSURE_OPTIONS[number];
    const [relation, setRelation] = useState<DisclosureOption>('Family');
    const [isAdmin, setIsAdmin] = useState(false);
    const [shortCode, setShortCode] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const [copied, setCopied] = useState(false);
    const [role, setRole] = useState<'worker' | 'responder'>('worker');

    const handleInvite = useCallback(async () => {
        const p = toE164(phone);
        const e = email.trim();
        const phoneStarted = phone.replace(/\D/g, '').replace(/^1/, '').length > 0;
        if (phoneStarted && !p) { setError('Enter a complete 10-digit phone number, or clear it and use email instead.'); return; }
        if (!p && !e) { setError('Enter a phone number or email.'); return; }
        setIsLoading(true);
        setError('');
        try {
            const result = await inviteMember(
                p || undefined,
                e || undefined,
                role,
                relation.trim() || undefined,
                isAdmin,
            );
            setShortCode(result.short_code);
        } catch (err: any) {
            setError(err.message || 'Failed to create invite. Try again.');
        } finally {
            setIsLoading(false);
        }
    }, [phone, email, role]);

    const handleShare = useCallback(async () => {
        await Share.share({
            message: `Join my safety group on Mantle! Use invite code: ${shortCode}`,
            title: 'Mantle Safety Group Invite',
        });
    }, [shortCode]);

    const handleCopy = useCallback(() => {
        Clipboard.setString(shortCode);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    }, [shortCode]);

    return (
        <SafeAreaView style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
                    <Icon name="arrow-back" size={24} color={colors.text} />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>Invite Someone</Text>
                <View style={{ width: 32 }} />
            </View>

            <View style={styles.content}>
                {!currentUserIsAdmin ? (
                    <View style={styles.lockedContainer}>
                        <Icon name="lock" size={48} color={colors.textMuted} />
                        <Text style={styles.lockedTitle}>Admin Only</Text>
                        <Text style={styles.lockedSubtitle}>Only group admins can send invites. Please contact your group admin to send invites</Text>
                    </View>
                ) : !shortCode ? (
                    <>
                        <View style={styles.iconWrapper}>
                            <Icon name="person-add" size={40} color={colors.accentGreen} />
                        </View>
                        <Text style={styles.title}>Invite someone</Text>
                        <Text style={styles.subtitle}>
                            Enter their phone number or email. They'll receive a code to join your safety group.
                        </Text>

                        {/* <Text style={styles.label}>Role</Text>
                        <View style={styles.rolePicker}>
                            <TouchableOpacity
                                style={[styles.roleOption, role === 'worker' && styles.roleOptionActive]}
                                onPress={() => setRole('worker')}
                            >
                                <Text style={[styles.roleOptionText, role === 'worker' && styles.roleOptionTextActive]}>Member</Text>
                                <Text style={[styles.roleOptionSub, role === 'worker' && styles.roleOptionSubActive]}>Person being cared for</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.roleOption, role === 'responder' && styles.roleOptionActive]}
                                onPress={() => setRole('responder')}
                            >
                                <Text style={[styles.roleOptionText, role === 'responder' && styles.roleOptionTextActive]}>Responder</Text>
                                <Text style={[styles.roleOptionSub, role === 'responder' && styles.roleOptionSubActive]}>Care provider or guardian</Text>
                            </TouchableOpacity>
                        </View> */}

                        {/* <View style={styles.adminRow}>
                            <View style={styles.adminRowText}>
                                <Text style={styles.adminRowTitle}>Group Admin</Text>
                                <Text style={styles.adminRowSub}>Can manage members and settings</Text>
                            </View>
                            <Switch
                                value={isAdmin}
                                onValueChange={setIsAdmin}
                                trackColor={{ false: colors.borderStrong, true: `${colors.accentGreen}88` }}
                                thumbColor={isAdmin ? colors.accentGreen : colors.textMuted}
                            />
                        </View> */}

                        <Text style={styles.label}>Phone Number</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="+1 512 000 0000"
                            placeholderTextColor={colors.textMuted}
                            value={phone}
                            onChangeText={t => { setPhone(p => formatPhoneNumber(t, p)); setError(''); }}
                            autoCapitalize="none"
                            keyboardType="phone-pad"
                            returnKeyType="next"
                        />

                        <Text style={[styles.label, { marginTop: 14 }]}>Email Address</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="mom@example.com"
                            placeholderTextColor={colors.textMuted}
                            value={email}
                            onChangeText={t => { setEmail(t); setError(''); }}
                            autoCapitalize="none"
                            keyboardType="email-address"
                            returnKeyType="done"
                        />

                        <Text style={[styles.label, { marginTop: 14 }]}>Relationship</Text>
                        <View style={styles.disclosurePicker}>
                            {DISCLOSURE_OPTIONS.map(option => (
                                <TouchableOpacity
                                    key={option}
                                    style={[styles.disclosureOption, relation === option && styles.disclosureOptionActive]}
                                    onPress={() => setRelation(option)}
                                    activeOpacity={0.7}
                                >
                                    <View style={[styles.disclosureRadio, relation === option && styles.disclosureRadioActive]}>
                                        {relation === option && <View style={styles.disclosureRadioDot} />}
                                    </View>
                                    <Text style={[styles.disclosureOptionText, relation === option && styles.disclosureOptionTextActive]}>
                                        {option}
                                    </Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                        {error ? <Text style={styles.errorText}>{error}</Text> : null}

                        <TouchableOpacity
                            style={[styles.primaryButton, isLoading && styles.primaryButtonDisabled]}
                            onPress={handleInvite}
                            disabled={isLoading}
                        >
                            {isLoading
                                ? <ActivityIndicator color="#fff" />
                                : <Text style={styles.primaryButtonText}>Create Invite</Text>}
                        </TouchableOpacity>
                    </>
                ) : (
                    <>
                        <View style={styles.successIcon}>
                            <Icon name="check-circle" size={48} color={colors.accentGreen} />
                        </View>
                        <Text style={styles.title}>Invite Ready</Text>
                        <Text style={styles.subtitle}>Share this code with {isCompletePhoneNumber(phone) ? phone : email.trim()}</Text>

                        <View style={styles.codeBox}>
                            <Text style={styles.codeText}>{shortCode}</Text>
                        </View>

                        <TouchableOpacity style={[styles.primaryButton, { backgroundColor: colors.accentGreen }]} onPress={handleShare}>
                            <Icon name="share" size={18} color="#fff" />
                            <Text style={styles.primaryButtonText}>Share Code</Text>
                        </TouchableOpacity>

                        <TouchableOpacity style={styles.copyButton} onPress={handleCopy}>
                            <Icon name={copied ? 'check' : 'content-copy'} size={18} color={copied ? colors.accentGreen : colors.textSecondary} />
                            <Text style={[styles.copyButtonText, { color: copied ? colors.accentGreen : colors.textSecondary }]}>
                                {copied ? 'Copied!' : 'Copy Code'}
                            </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={styles.secondaryButton}
                            onPress={() => { setShortCode(''); setPhone(formatPhoneNumber('')); setEmail(''); setRelation('Family'); setIsAdmin(false); }}
                        >
                            <Text style={styles.secondaryButtonText}>Invite someone else</Text>
                        </TouchableOpacity>
                    </>
                )}
            </View>
        </SafeAreaView>
    );
}

function makeStyles(colors: ReturnType<typeof import('../../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: { flex: 1, backgroundColor: colors.bg },
        header: {
            flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
            paddingHorizontal: 16, paddingVertical: 12,
            borderBottomWidth: 1, borderBottomColor: colors.border,
        },
        backButton: { padding: 4 },
        headerTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
        content: { flex: 1, paddingHorizontal: 32, paddingTop: 40 },
        iconWrapper: { alignSelf: 'center', marginBottom: 16 },
        successIcon: { alignSelf: 'center', marginBottom: 16 },
        title: { fontSize: 22, fontWeight: '800', color: colors.text, textAlign: 'center' },
        subtitle: { fontSize: 14, color: colors.textMuted, textAlign: 'center', marginTop: 8, lineHeight: 20, marginBottom: 28 },
        label: {
            fontSize: 12, fontWeight: '600', color: colors.textSecondary,
            textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 8,
        },
        input: {
            backgroundColor: colors.bgCard, color: colors.text,
            borderRadius: 12, paddingHorizontal: 20, paddingVertical: 16,
            fontSize: 16, borderWidth: 1, borderColor: colors.borderStrong, marginBottom: 4,
        },
        rolePicker: {
            flexDirection: 'row', gap: 10, marginBottom: 24,
        },
        roleOption: {
            flex: 1, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14,
            borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.bgCard,
            alignItems: 'center',
        },
        roleOptionActive: {
            borderColor: colors.accentGreen, backgroundColor: `${colors.accentGreen}18`,
        },
        roleOptionText: { fontSize: 14, fontWeight: '700', color: colors.textSecondary },
        roleOptionTextActive: { color: colors.accentGreen },
        roleOptionSub: { fontSize: 11, color: colors.textMuted, marginTop: 2, textAlign: 'center' },
        roleOptionSubActive: { color: colors.accentGreen },
        optionalSuffix: { fontWeight: '400', textTransform: 'none', letterSpacing: 0 },
        disclosurePicker: { gap: 8, marginBottom: 4 },
        disclosureOption: {
            flexDirection: 'row', alignItems: 'center', gap: 12,
            backgroundColor: colors.bgCard, borderRadius: 12,
            paddingHorizontal: 16, paddingVertical: 14,
            borderWidth: 1.5, borderColor: colors.border,
        },
        disclosureOptionActive: { borderColor: colors.accentGreen, backgroundColor: `${colors.accentGreen}10` },
        disclosureOptionText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary, flex: 1 },
        disclosureOptionTextActive: { color: colors.accentGreen },
        disclosureRadio: {
            width: 20, height: 20, borderRadius: 10,
            borderWidth: 2, borderColor: colors.borderStrong,
            alignItems: 'center', justifyContent: 'center',
        },
        disclosureRadioActive: { borderColor: colors.accentGreen },
        disclosureRadioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accentGreen },
        adminRow: {
            flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
            backgroundColor: colors.bgCard, borderRadius: 12, padding: 16,
            borderWidth: 1, borderColor: colors.border, marginBottom: 24,
        },
        adminRowText: { flex: 1, marginRight: 12 },
        adminRowTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
        adminRowSub: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
        errorText: { color: colors.accentRed, fontSize: 13, textAlign: 'center', marginTop: 12, marginBottom: 8, fontWeight: '600' },
        primaryButton: {
            backgroundColor: colors.accentGreen, borderRadius: 12,
            paddingVertical: 16, alignItems: 'center', justifyContent: 'center',
            marginTop: 20, flexDirection: 'row', gap: 8,
        },
        primaryButtonDisabled: { opacity: 0.7 },
        primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
        secondaryButton: { alignItems: 'center', marginTop: 16 },
        secondaryButtonText: { fontSize: 14, color: colors.textMuted },
        codeBox: {
            alignSelf: 'center', backgroundColor: colors.bgCard,
            borderRadius: 16, paddingHorizontal: 32, paddingVertical: 20,
            borderWidth: 2, borderColor: `${colors.accentGreen}44`,
        },
        codeText: { fontSize: 36, fontWeight: '800', letterSpacing: 10, color: colors.text },
        copyButton: {
            flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
            gap: 8, marginTop: 12, paddingVertical: 14,
            borderRadius: 12, borderWidth: 1, borderColor: colors.borderStrong,
            backgroundColor: colors.bgCard,
        },
        copyButtonText: { fontSize: 15, fontWeight: '600' },
        lockedContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
        lockedTitle: { fontSize: 20, fontWeight: '700', color: colors.text },
        lockedSubtitle: { fontSize: 14, color: colors.textMuted, textAlign: 'center' },
    });
}
