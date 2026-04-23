import React, { useState, useEffect, useMemo } from 'react';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    StatusBar,
    TouchableOpacity,
    TextInput,
    Alert,
    Vibration,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { MedicalProfile } from '../types';
import { saveMedicalProfile, loadMedicalProfile } from '../utils/storage';
import { useTheme } from '../contexts/ThemeContext';

type RootStackParamList = {
    Settings: undefined;
    MedicalID: undefined;
};

type Props = NativeStackScreenProps<RootStackParamList, 'MedicalID'>;

const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const DEFAULT_PROFILE: MedicalProfile = {
    bloodType: '',
    allergies: [],
    medications: [],
    conditions: [],
    emergencyContacts: [],
    organDonor: false,
    notes: '',
};

export default function MedicalIDScreen({ navigation }: Props) {
    const [profile, setProfile] = useState<MedicalProfile>(DEFAULT_PROFILE);
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);
    const [editing, setEditing] = useState(false);
    const [newAllergy, setNewAllergy] = useState('');
    const [newMedication, setNewMedication] = useState('');
    const [newCondition, setNewCondition] = useState('');
    const [contactName, setContactName] = useState('');
    const [contactPhone, setContactPhone] = useState('');
    const [contactRelationship, setContactRelationship] = useState('');

    useEffect(() => {
        loadMedicalProfile().then(data => {
            if (data) setProfile(data);
        });
    }, []);

    const handleSave = async () => {
        await saveMedicalProfile(profile);
        Vibration.vibrate(40);
        setEditing(false);
        Alert.alert('Saved', 'Your Medical ID has been updated.');
    };

    const addItem = (field: 'allergies' | 'medications' | 'conditions', value: string, setter: (v: string) => void) => {
        if (!value.trim()) return;
        setProfile(prev => ({
            ...prev,
            [field]: [...prev[field], value.trim()],
        }));
        setter('');
    };

    const removeItem = (field: 'allergies' | 'medications' | 'conditions', index: number) => {
        setProfile(prev => ({
            ...prev,
            [field]: prev[field].filter((_, i) => i !== index),
        }));
    };

    const addContact = () => {
        if (!contactName.trim() || !contactPhone.trim()) return;
        setProfile(prev => ({
            ...prev,
            emergencyContacts: [...prev.emergencyContacts, {
                name: contactName.trim(),
                phone: contactPhone.trim(),
                relationship: contactRelationship.trim() || 'Other',
            }],
        }));
        setContactName('');
        setContactPhone('');
        setContactRelationship('');
    };

    const removeContact = (index: number) => {
        setProfile(prev => ({
            ...prev,
            emergencyContacts: prev.emergencyContacts.filter((_, i) => i !== index),
        }));
    };

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* Header */}
            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()}>
                    <Icon name="arrow-back-ios" size={24} color={colors.text} />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>MEDICAL ID</Text>
                <TouchableOpacity onPress={editing ? handleSave : () => setEditing(true)}>
                    <Text style={[styles.editButton, editing && { color: '#10b981' }]}>
                        {editing ? 'Save' : 'Edit'}
                    </Text>
                </TouchableOpacity>
            </View>

            <ScrollView style={styles.content} keyboardShouldPersistTaps="handled">
                {/* Preview Card */}
                <View style={styles.previewCard}>
                    <View style={styles.previewHeader}>
                        <Icon name="favorite" size={20} color="#ef4444" />
                        <Text style={styles.previewTitle}>Emergency Medical Card</Text>
                    </View>
                    <Text style={styles.previewSubtitle}>
                        This information is visible to responders during an emergency.
                    </Text>
                </View>

                {/* Blood Type */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>BLOOD TYPE</Text>
                    <View style={styles.bloodTypeGrid}>
                        {BLOOD_TYPES.map(type => (
                            <TouchableOpacity
                                key={type}
                                style={[
                                    styles.bloodTypeChip,
                                    profile.bloodType === type && styles.bloodTypeChipActive,
                                ]}
                                onPress={() => editing && setProfile(prev => ({ ...prev, bloodType: type }))}
                                disabled={!editing}>
                                <Text style={[
                                    styles.bloodTypeText,
                                    profile.bloodType === type && styles.bloodTypeTextActive,
                                ]}>
                                    {type}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                </View>

                {/* Allergies */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>ALLERGIES</Text>
                    <View style={styles.tagContainer}>
                        {profile.allergies.map((item, i) => (
                            <View key={i} style={styles.tag}>
                                <Text style={styles.tagText}>{item}</Text>
                                {editing && (
                                    <TouchableOpacity onPress={() => removeItem('allergies', i)}>
                                        <Icon name="close" size={14} color="#94a3b8" />
                                    </TouchableOpacity>
                                )}
                            </View>
                        ))}
                        {profile.allergies.length === 0 && !editing && (
                            <Text style={styles.emptyText}>None listed</Text>
                        )}
                    </View>
                    {editing && (
                        <View style={styles.addRow}>
                            <TextInput
                                style={styles.addInput}
                                value={newAllergy}
                                onChangeText={setNewAllergy}
                                placeholder="Add allergy..."
                                placeholderTextColor="#475569"
                                onSubmitEditing={() => addItem('allergies', newAllergy, setNewAllergy)}
                            />
                            <TouchableOpacity
                                style={styles.addButton}
                                onPress={() => addItem('allergies', newAllergy, setNewAllergy)}>
                                <Icon name="add" size={20} color="#3b82f6" />
                            </TouchableOpacity>
                        </View>
                    )}
                </View>

                {/* Medications */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>MEDICATIONS</Text>
                    <View style={styles.tagContainer}>
                        {profile.medications.map((item, i) => (
                            <View key={i} style={[styles.tag, { borderColor: 'rgba(139, 92, 246, 0.3)' }]}>
                                <Text style={[styles.tagText, { color: '#a78bfa' }]}>{item}</Text>
                                {editing && (
                                    <TouchableOpacity onPress={() => removeItem('medications', i)}>
                                        <Icon name="close" size={14} color="#94a3b8" />
                                    </TouchableOpacity>
                                )}
                            </View>
                        ))}
                        {profile.medications.length === 0 && !editing && (
                            <Text style={styles.emptyText}>None listed</Text>
                        )}
                    </View>
                    {editing && (
                        <View style={styles.addRow}>
                            <TextInput
                                style={styles.addInput}
                                value={newMedication}
                                onChangeText={setNewMedication}
                                placeholder="Add medication..."
                                placeholderTextColor="#475569"
                                onSubmitEditing={() => addItem('medications', newMedication, setNewMedication)}
                            />
                            <TouchableOpacity
                                style={styles.addButton}
                                onPress={() => addItem('medications', newMedication, setNewMedication)}>
                                <Icon name="add" size={20} color="#3b82f6" />
                            </TouchableOpacity>
                        </View>
                    )}
                </View>

                {/* Conditions */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>MEDICAL CONDITIONS</Text>
                    <View style={styles.tagContainer}>
                        {profile.conditions.map((item, i) => (
                            <View key={i} style={[styles.tag, { borderColor: 'rgba(245, 158, 11, 0.3)' }]}>
                                <Text style={[styles.tagText, { color: '#fbbf24' }]}>{item}</Text>
                                {editing && (
                                    <TouchableOpacity onPress={() => removeItem('conditions', i)}>
                                        <Icon name="close" size={14} color="#94a3b8" />
                                    </TouchableOpacity>
                                )}
                            </View>
                        ))}
                        {profile.conditions.length === 0 && !editing && (
                            <Text style={styles.emptyText}>None listed</Text>
                        )}
                    </View>
                    {editing && (
                        <View style={styles.addRow}>
                            <TextInput
                                style={styles.addInput}
                                value={newCondition}
                                onChangeText={setNewCondition}
                                placeholder="Add condition..."
                                placeholderTextColor="#475569"
                                onSubmitEditing={() => addItem('conditions', newCondition, setNewCondition)}
                            />
                            <TouchableOpacity
                                style={styles.addButton}
                                onPress={() => addItem('conditions', newCondition, setNewCondition)}>
                                <Icon name="add" size={20} color="#3b82f6" />
                            </TouchableOpacity>
                        </View>
                    )}
                </View>

                {/* Emergency Contacts */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>EMERGENCY CONTACTS</Text>
                    {profile.emergencyContacts.map((contact, i) => (
                        <View key={i} style={styles.contactCard}>
                            <View style={styles.contactIcon}>
                                <Icon name="person" size={18} color="#3b82f6" />
                            </View>
                            <View style={styles.contactInfo}>
                                <Text style={styles.contactName}>{contact.name}</Text>
                                <Text style={styles.contactDetail}>{contact.phone} • {contact.relationship}</Text>
                            </View>
                            {editing && (
                                <TouchableOpacity onPress={() => removeContact(i)}>
                                    <Icon name="remove-circle" size={22} color="#ef4444" />
                                </TouchableOpacity>
                            )}
                        </View>
                    ))}
                    {profile.emergencyContacts.length === 0 && !editing && (
                        <Text style={styles.emptyText}>No emergency contacts added</Text>
                    )}
                    {editing && (
                        <View style={styles.addContactForm}>
                            <TextInput
                                style={styles.contactInput}
                                value={contactName}
                                onChangeText={setContactName}
                                placeholder="Name"
                                placeholderTextColor="#475569"
                            />
                            <TextInput
                                style={styles.contactInput}
                                value={contactPhone}
                                onChangeText={setContactPhone}
                                placeholder="Phone"
                                placeholderTextColor="#475569"
                                keyboardType="phone-pad"
                            />
                            <TextInput
                                style={styles.contactInput}
                                value={contactRelationship}
                                onChangeText={setContactRelationship}
                                placeholder="Relationship (e.g. Spouse)"
                                placeholderTextColor="#475569"
                            />
                            <TouchableOpacity style={styles.addContactButton} onPress={addContact}>
                                <Icon name="person-add" size={18} color="#fff" />
                                <Text style={styles.addContactText}>Add Contact</Text>
                            </TouchableOpacity>
                        </View>
                    )}
                </View>

                {/* Notes */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>ADDITIONAL NOTES</Text>
                    {editing ? (
                        <TextInput
                            style={styles.notesInput}
                            value={profile.notes}
                            onChangeText={text => setProfile(prev => ({ ...prev, notes: text }))}
                            placeholder="Any additional medical information..."
                            placeholderTextColor="#475569"
                            multiline
                            numberOfLines={3}
                            textAlignVertical="top"
                        />
                    ) : (
                        <Text style={styles.notesText}>
                            {profile.notes || 'No additional notes'}
                        </Text>
                    )}
                </View>

                <View style={{ height: 40 }} />
            </ScrollView>
        </View>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: colors.bgTertiary,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 60,
        paddingHorizontal: 20,
        paddingBottom: 20,
        borderBottomWidth: 1,
        borderBottomColor: colors.borderSubtle,
    },
    headerTitle: {
        fontSize: 16,
        fontWeight: 'bold',
        color: colors.text,
        letterSpacing: 1,
    },
    editButton: {
        fontSize: 15,
        fontWeight: '600',
        color: '#3b82f6',
    },
    content: {
        flex: 1,
        padding: 20,
    },
    previewCard: {
        backgroundColor: 'rgba(239, 68, 68, 0.08)',
        borderRadius: 12,
        padding: 16,
        borderWidth: 1,
        borderColor: 'rgba(239, 68, 68, 0.2)',
        marginBottom: 24,
    },
    previewHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginBottom: 6,
    },
    previewTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: '#ef4444',
    },
    previewSubtitle: {
        fontSize: 12,
        color: colors.textMuted,
        lineHeight: 18,
    },
    section: {
        marginBottom: 24,
    },
    sectionTitle: {
        fontSize: 11,
        fontWeight: '700',
        color: colors.textMuted,
        letterSpacing: 1,
        marginBottom: 12,
    },
    bloodTypeGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    bloodTypeChip: {
        width: 56,
        height: 40,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.bgCard,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
    },
    bloodTypeChipActive: {
        backgroundColor: 'rgba(239, 68, 68, 0.15)',
        borderColor: '#ef4444',
    },
    bloodTypeText: {
        fontSize: 14,
        fontWeight: '600',
        color: colors.textMuted,
    },
    bloodTypeTextActive: {
        color: '#ef4444',
    },
    tagContainer: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    tag: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 6,
        paddingHorizontal: 12,
        borderRadius: 8,
        backgroundColor: 'rgba(59, 130, 246, 0.08)',
        borderWidth: 1,
        borderColor: 'rgba(59, 130, 246, 0.2)',
        gap: 6,
    },
    tagText: {
        fontSize: 13,
        color: colors.accent,
    },
    emptyText: {
        fontSize: 13,
        color: colors.textMuted,
        fontStyle: 'italic',
    },
    addRow: {
        flexDirection: 'row',
        marginTop: 10,
        gap: 8,
    },
    addInput: {
        flex: 1,
        backgroundColor: colors.bgCard,
        borderRadius: 10,
        padding: 12,
        color: colors.text,
        fontSize: 14,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
    },
    addButton: {
        width: 44,
        height: 44,
        borderRadius: 10,
        backgroundColor: 'rgba(59, 130, 246, 0.15)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    contactCard: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: colors.bgCard,
        borderRadius: 10,
        padding: 14,
        marginBottom: 8,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
    },
    contactIcon: {
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: 'rgba(59, 130, 246, 0.15)',
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 12,
    },
    contactInfo: {
        flex: 1,
    },
    contactName: {
        fontSize: 14,
        fontWeight: '600',
        color: colors.text,
    },
    contactDetail: {
        fontSize: 12,
        color: colors.textMuted,
        marginTop: 2,
    },
    addContactForm: {
        marginTop: 10,
        gap: 8,
    },
    contactInput: {
        backgroundColor: colors.bgCard,
        borderRadius: 10,
        padding: 12,
        color: colors.text,
        fontSize: 14,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
    },
    addContactButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#3b82f6',
        borderRadius: 10,
        padding: 14,
        gap: 8,
    },
    addContactText: {
        fontSize: 14,
        fontWeight: '600',
        color: '#fff',
    },
    notesInput: {
        backgroundColor: colors.bgCard,
        borderRadius: 10,
        padding: 14,
        color: colors.text,
        fontSize: 14,
        minHeight: 80,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
    },
    notesText: {
        fontSize: 14,
        color: colors.textSecondary,
        lineHeight: 20,
    },
});
}
