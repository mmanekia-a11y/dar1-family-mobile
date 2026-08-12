/**
 * RFTConnectionModal
 *
 * Shown when the user has RFT enabled but the button hasn't been confirmed
 * connected this shift. Asks the user to press the physical button once.
 * A single press confirms connection and dismisses the modal.
 */

import React, { useEffect, useRef } from 'react';
import {
    View,
    Text,
    StyleSheet,
    Modal,
    Animated,
    TouchableOpacity,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../contexts/ThemeContext';

interface Props {
    visible: boolean;
    onDismiss: () => void; // called when user skips — does NOT mark connected
}

export default function RFTConnectionModal({ visible, onDismiss }: Props) {
    const { colors } = useTheme();
    const pulseAnim = useRef(new Animated.Value(1)).current;

    useEffect(() => {
        if (!visible) return;
        const loop = Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, { toValue: 1.15, duration: 700, useNativeDriver: true }),
                Animated.timing(pulseAnim, { toValue: 1, duration: 700, useNativeDriver: true }),
            ])
        );
        loop.start();
        return () => loop.stop();
    }, [visible, pulseAnim]);

    return (
        <Modal visible={visible} transparent animationType="fade" statusBarTranslucent>
            <View style={styles.overlay}>
                <View style={[styles.card, { backgroundColor: colors.bgCard, borderColor: colors.borderStrong }]}>

                    {/* Icon */}
                    <Animated.View style={[styles.iconRing, { transform: [{ scale: pulseAnim }] }]}>
                        <Icon name="stop" size={36} color="#10b981" />
                    </Animated.View>

                    <Text style={[styles.title, { color: colors.text }]}>RFT Button Connected?</Text>
                    <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                        Press your RFT button once to confirm it's connected.{'\n'}
                        After this, pressing the button will call 911.
                    </Text>

                    <View style={styles.waitingRow}>
                        <Animated.View style={[styles.dot, { opacity: pulseAnim.interpolate({ inputRange: [1, 1.15], outputRange: [0.4, 1] }) }]} />
                        <Text style={[styles.waitingText, { color: colors.textMuted }]}>Waiting for button press…</Text>
                    </View>

                    <TouchableOpacity style={[styles.skipBtn, { borderColor: colors.borderStrong }]} onPress={onDismiss}>
                        <Text style={[styles.skipText, { color: colors.textMuted }]}>Skip for now</Text>
                    </TouchableOpacity>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.7)',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 32,
    },
    card: {
        width: '100%',
        borderRadius: 20,
        borderWidth: 1,
        padding: 28,
        alignItems: 'center',
        gap: 12,
    },
    iconRing: {
        width: 80,
        height: 80,
        borderRadius: 40,
        backgroundColor: 'rgba(16,185,129,0.12)',
        borderWidth: 2,
        borderColor: '#10b981',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 4,
    },
    title: {
        fontSize: 20,
        fontWeight: '700',
        textAlign: 'center',
    },
    subtitle: {
        fontSize: 14,
        textAlign: 'center',
        lineHeight: 22,
    },
    waitingRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginTop: 8,
    },
    dot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: '#10b981',
    },
    waitingText: {
        fontSize: 13,
        fontWeight: '600',
    },
    skipBtn: {
        marginTop: 8,
        paddingVertical: 12,
        paddingHorizontal: 32,
        borderRadius: 10,
        borderWidth: 1,
    },
    skipText: {
        fontSize: 14,
        fontWeight: '600',
    },
});
