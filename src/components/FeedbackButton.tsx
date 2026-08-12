import React, { useState, useCallback, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    Modal,
    TextInput,
    Image,
    Platform,
    Alert,
    ActionSheetIOS,
    KeyboardAvoidingView,
    ScrollView,
    ViewStyle,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../contexts/ThemeContext';
import { selectImageFile, capturePhoto, type UploadedFile } from '../utils/fileUpload';
import { API_BASE_URL } from '../utils/apiClient';

interface FeedbackButtonProps {
    iconSize?: number;
    /** Show the "Give Feedback" label next to the icon. Defaults to false (icon only). */
    showLabel?: boolean;
    /** Style applied to the trigger TouchableOpacity, useful for matching host screen button styles. */
    style?: ViewStyle;
    /** Optional label identifying which screen the feedback came from. */
    screenName?: string;
}

export default function FeedbackButton({
    iconSize = 16,
    showLabel = false,
    style,
    screenName,
}: FeedbackButtonProps) {
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const [showModal, setShowModal] = useState(false);
    const [comment, setComment] = useState('');
    const [screenshot, setScreenshot] = useState<UploadedFile | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const canSubmit = (comment.trim().length > 0 || screenshot !== null) && !submitting;

    const handlePickImage = useCallback(() => {
        if (Platform.OS === 'ios') {
            ActionSheetIOS.showActionSheetWithOptions(
                { options: ['Cancel', 'Take Photo', 'Choose from Library'], cancelButtonIndex: 0 },
                async (idx) => {
                    if (idx === 1) {
                        const file = await capturePhoto();
                        if (file) setScreenshot(file);
                    } else if (idx === 2) {
                        const file = await selectImageFile();
                        if (file) setScreenshot(file);
                    }
                },
            );
        } else {
            Alert.alert('Add Screenshot', '', [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Take Photo',
                    onPress: async () => {
                        const file = await capturePhoto();
                        if (file) setScreenshot(file);
                    },
                },
                {
                    text: 'Choose from Library',
                    onPress: async () => {
                        const file = await selectImageFile();
                        if (file) setScreenshot(file);
                    },
                },
            ]);
        }
    }, []);

    const handleSubmit = useCallback(async () => {
        if (!canSubmit) return;
        setSubmitting(true);
        try {
            const body = new FormData();
            const text = [screenName ? `[${screenName}] ` : '', comment.trim()].join('');
            body.append('text', text);
            if (screenshot) {
                body.append('image', {
                    uri: screenshot.url,
                    name: screenshot.name,
                    type: screenshot.type,
                } as unknown as Blob);
            }
            const response = await fetch(`${API_BASE_URL}/feedback`, {
                method: 'POST',
                body,
            });
            if (!response.ok) {
                throw new Error(`Server error ${response.status}`);
            }
            setShowModal(false);
            setComment('');
            setScreenshot(null);
            Alert.alert('Thank you!', 'Your feedback has been received.');
        } catch (err) {
            console.error('[FeedbackButton] handleSubmit failed:', err);
            Alert.alert('Failed to send', 'Please check your connection and try again.');
        } finally {
            setSubmitting(false);
        }
    }, [canSubmit, comment, screenName, screenshot]);

    return (
        <>
            <TouchableOpacity
                style={[styles.triggerBtn, !showLabel && styles.triggerBtnIconOnly, style]}
                onPress={() => setShowModal(true)}
                activeOpacity={0.7}
            >
                <Icon name="rate-review" size={iconSize} color={colors.isDark ? '#a5b4fc' : '#1d4ed8'} />
                {showLabel && <Text style={styles.triggerLabel}>Give Feedback</Text>}
            </TouchableOpacity>

            <Modal
                visible={showModal}
                animationType="slide"
                presentationStyle="pageSheet"
                onRequestClose={() => setShowModal(false)}
            >
                <KeyboardAvoidingView
                    style={styles.container}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <View style={styles.header}>
                        <TouchableOpacity onPress={() => setShowModal(false)}>
                            <Icon name="close" size={24} color={colors.text} />
                        </TouchableOpacity>
                        <Text style={styles.headerTitle}>Share Feedback</Text>
                        <View style={{ width: 24 }} />
                    </View>

                    <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
                        <Text style={styles.subtitle}>
                            Help us improve. What went well or could be better?
                        </Text>

                        {/* Screenshot attachment */}
                        <TouchableOpacity
                            style={[styles.screenshotBtn, screenshot ? styles.screenshotBtnFilled : undefined]}
                            onPress={handlePickImage}
                            activeOpacity={0.8}
                        >
                            {screenshot ? (
                                <>
                                    <Image
                                        source={{ uri: screenshot.url }}
                                        style={styles.screenshotPreview}
                                        resizeMode="cover"
                                    />
                                    <View style={styles.screenshotOverlay}>
                                        <Icon name="edit" size={16} color="#fff" />
                                        <Text style={styles.screenshotChangeText}>Change</Text>
                                    </View>
                                </>
                            ) : (
                                <>
                                    <Icon name="add-a-photo" size={28} color={colors.accent} />
                                    <Text style={styles.screenshotText}>Add Screenshot</Text>
                                    <Text style={styles.screenshotHint}>Tap to attach a photo</Text>
                                </>
                            )}
                        </TouchableOpacity>

                        {/* Comment */}
                        <TextInput
                            style={styles.input}
                            placeholder="Describe your experience, report a bug, or suggest an improvement..."
                            placeholderTextColor={colors.textMuted}
                            value={comment}
                            onChangeText={setComment}
                            multiline
                            numberOfLines={6}
                            textAlignVertical="top"
                        />

                        <TouchableOpacity
                            style={[styles.submitBtn, !canSubmit ? styles.submitBtnDisabled : undefined]}
                            onPress={handleSubmit}
                            disabled={!canSubmit}
                        >
                            <Icon name="send" size={18} color="#fff" />
                            <Text style={styles.submitText}>
                                {submitting ? 'Sending…' : 'Send Feedback'}
                            </Text>
                        </TouchableOpacity>
                    </ScrollView>
                </KeyboardAvoidingView>
            </Modal>
        </>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        triggerBtn: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 20,
            backgroundColor: colors.isDark ? 'rgba(99,102,241,0.15)' : 'rgba(29,78,216,0.08)',
            borderWidth: 1,
            borderColor: colors.isDark ? 'rgba(99,102,241,0.4)' : 'rgba(29,78,216,0.2)',
        },
        triggerBtnIconOnly: {
            paddingHorizontal: 6,
            paddingVertical: 6,
        },
        triggerLabel: {
            fontSize: 11,
            fontWeight: '700',
            color: colors.isDark ? '#a5b4fc' : '#1d4ed8',
            letterSpacing: 0.3,
        },
        container: {
            flex: 1,
            backgroundColor: colors.bg,
        },
        header: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: 20,
            paddingTop: 60,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
        },
        headerTitle: {
            fontSize: 18,
            fontWeight: '800',
            color: colors.text,
        },
        body: {
            flex: 1,
            padding: 20,
        },
        subtitle: {
            fontSize: 14,
            color: colors.textSecondary,
            lineHeight: 20,
            marginBottom: 20,
        },
        screenshotBtn: {
            height: 140,
            borderRadius: 16,
            borderWidth: 2,
            borderColor: `${colors.accent}40`,
            borderStyle: 'dashed',
            backgroundColor: `${colors.accent}0A`,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 16,
            gap: 6,
            overflow: 'hidden',
        },
        screenshotBtnFilled: {
            borderStyle: 'solid',
            borderColor: colors.accent,
        },
        screenshotPreview: {
            width: '100%',
            height: '100%',
            borderRadius: 14,
        },
        screenshotOverlay: {
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.4)',
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'row',
            gap: 6,
        },
        screenshotChangeText: {
            color: '#fff',
            fontSize: 14,
            fontWeight: '700',
        },
        screenshotText: {
            color: colors.accent,
            fontSize: 14,
            fontWeight: '700',
        },
        screenshotHint: {
            color: colors.textMuted,
            fontSize: 12,
        },
        input: {
            backgroundColor: colors.bgCard,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: colors.borderStrong,
            padding: 16,
            color: colors.text,
            fontSize: 14,
            lineHeight: 22,
            minHeight: 140,
            marginBottom: 16,
        },
        submitBtn: {
            backgroundColor: colors.accent,
            borderRadius: 14,
            paddingVertical: 16,
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'row',
            gap: 8,
            marginBottom: 40,
        },
        submitBtnDisabled: {
            opacity: 0.4,
        },
        submitText: {
            color: '#fff',
            fontSize: 16,
            fontWeight: '800',
            letterSpacing: 0.5,
        },
    });
}
