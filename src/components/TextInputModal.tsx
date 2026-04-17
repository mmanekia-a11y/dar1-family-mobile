import React, { useState, useMemo } from 'react';
import {
    Modal,
    View,
    Text,
    TextInput,
    TouchableOpacity,
    StyleSheet,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../contexts/ThemeContext';

type TextInputModalProps = {
    visible: boolean;
    onClose: () => void;
    onSubmit: (text: string) => void;
};

export default function TextInputModal({
    visible,
    onClose,
    onSubmit,
}: TextInputModalProps) {
    const [text, setText] = useState('');
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const handleSubmit = () => {
        if (text.trim().length > 0) {
            onSubmit(text.trim());
            setText('');
        }
    };

    const handleClose = () => {
        setText('');
        onClose();
    };

    return (
        <Modal
            visible={visible}
            animationType="slide"
            transparent={false}
            onRequestClose={handleClose}>
            <KeyboardAvoidingView
                style={styles.container}
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
                <View style={styles.header}>
                    <TouchableOpacity onPress={handleClose}>
                        <Icon name="close" size={28} color={colors.text} />
                    </TouchableOpacity>
                    <Text style={styles.headerTitle}>Describe Emergency</Text>
                    <View style={{ width: 28 }} />
                </View>

                <ScrollView
                    style={styles.content}
                    keyboardShouldPersistTaps="handled">
                    <View style={styles.instructionBox}>
                        <Icon name="info" size={20} color="#3b82f6" />
                        <Text style={styles.instructionText}>
                            Type details about the emergency. Include location, type of
                            emergency, and any other relevant information.
                        </Text>
                    </View>

                    <TextInput
                        style={styles.textInput}
                        value={text}
                        onChangeText={setText}
                        placeholder="E.g., Medical emergency at 123 Main St. Person unconscious..."
                        placeholderTextColor={colors.textMuted}
                        multiline
                        numberOfLines={8}
                        textAlignVertical="top"
                        autoFocus
                    />

                    <View style={styles.charCounter}>
                        <Text style={styles.charCounterText}>
                            {text.length} characters
                        </Text>
                    </View>
                </ScrollView>

                <View style={styles.footer}>
                    <TouchableOpacity
                        style={[
                            styles.submitButton,
                            text.trim().length === 0 && styles.submitButtonDisabled,
                        ]}
                        onPress={handleSubmit}
                        disabled={text.trim().length === 0}>
                        <Icon name="emergency" size={24} color="#fff" />
                        <Text style={styles.submitButtonText}>
                            SUBMIT EMERGENCY REPORT
                        </Text>
                    </TouchableOpacity>
                </View>
            </KeyboardAvoidingView>
        </Modal>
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
            fontSize: 18,
            fontWeight: 'bold',
            color: colors.text,
        },
        content: {
            flex: 1,
            paddingHorizontal: 20,
            paddingTop: 20,
        },
        instructionBox: {
            flexDirection: 'row',
            backgroundColor: 'rgba(59, 130, 246, 0.1)',
            padding: 16,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: 'rgba(59, 130, 246, 0.3)',
            marginBottom: 24,
        },
        instructionText: {
            flex: 1,
            marginLeft: 12,
            fontSize: 14,
            color: colors.textSecondary,
            lineHeight: 20,
        },
        textInput: {
            backgroundColor: colors.bgCard,
            borderRadius: 12,
            padding: 16,
            color: colors.text,
            fontSize: 16,
            minHeight: 200,
            borderWidth: 1,
            borderColor: colors.borderSubtle,
        },
        charCounter: {
            alignItems: 'flex-end',
            marginTop: 8,
        },
        charCounterText: {
            fontSize: 12,
            color: colors.textMuted,
        },
        footer: {
            padding: 20,
            paddingBottom: 40,
            borderTopWidth: 1,
            borderTopColor: colors.borderSubtle,
        },
        submitButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#ef4444',
            paddingVertical: 18,
            borderRadius: 16,
            gap: 8,
        },
        submitButtonDisabled: {
            backgroundColor: colors.textMuted,
            opacity: 0.5,
        },
        submitButtonText: {
            color: '#fff',
            fontSize: 16,
            fontWeight: 'bold',
            marginLeft: 8,
        },
    });
}
