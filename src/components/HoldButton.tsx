import React, { useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    Animated,
    Vibration,
    TouchableOpacity,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';

const HOLD_DURATION = 1400; // ms to hold before triggering

interface Props {
    label: string;
    subLabel?: string;
    icon: string;
    color: string;
    width: number;
    onComplete: () => void;
}

export default function HoldButton({ label, subLabel, icon, color, width, onComplete }: Props) {
    const progress = useRef(new Animated.Value(0)).current;
    const animRef = useRef<Animated.CompositeAnimation | null>(null);
    const [holding, setHolding] = useState(false);
    const [triggered, setTriggered] = useState(false);

    const fillWidth = progress.interpolate({
        inputRange: [0, 1],
        outputRange: [0, width],
        extrapolate: 'clamp',
    });

    const handlePressIn = () => {
        if (triggered) return;
        setHolding(true);
        Vibration.vibrate(10);

        animRef.current = Animated.timing(progress, {
            toValue: 1,
            duration: HOLD_DURATION,
            useNativeDriver: false,
        });

        animRef.current.start(({ finished }) => {
            if (finished) {
                setTriggered(true);
                setHolding(false);
                Vibration.vibrate([0, 80, 60, 120]);
                onComplete();
                // Reset after a brief delay
                setTimeout(() => {
                    Animated.timing(progress, {
                        toValue: 0,
                        duration: 300,
                        useNativeDriver: false,
                    }).start(() => setTriggered(false));
                }, 600);
            }
        });
    };

    const handlePressOut = () => {
        if (triggered) return;
        animRef.current?.stop();
        setHolding(false);
        Animated.spring(progress, {
            toValue: 0,
            useNativeDriver: false,
            bounciness: 0,
            speed: 20,
        }).start();
    };

    return (
        <TouchableOpacity
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            activeOpacity={0.85}
            style={[
                styles.track,
                {
                    width,
                    borderColor: color + (holding ? '80' : '40'),
                    backgroundColor: color + (holding ? '30' : '20'),
                },
            ]}
        >
            {/* Fill bar */}
            <Animated.View
                pointerEvents="none"
                style={[styles.fill, { width: fillWidth, backgroundColor: color + '35' }]}
            />

            {/* Content */}
            <View style={styles.content} pointerEvents="none">
                <View style={[styles.iconWrap, { backgroundColor: color + (holding ? '50' : '40') }]}>
                    <Icon name={triggered ? 'check' : icon} size={20} color={color} />
                </View>
                <View style={styles.textWrap}>
                    <Text style={[styles.label, { color }]}>{label}</Text>
                    <Text style={[styles.subLabel, { color: color + '99' }]}>
                        {triggered ? 'Sent!' : holding ? 'Keep holding…' : (subLabel ?? 'Hold to activate')}
                    </Text>
                </View>
            </View>
        </TouchableOpacity>
    );
}

const styles = StyleSheet.create({
    track: {
        height: 64,
        borderRadius: 16,
        borderWidth: 1.5,
        overflow: 'hidden',
        justifyContent: 'center',
    },
    fill: {
        position: 'absolute',
        left: 0,
        top: 0,
        bottom: 0,
    },
    content: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 14,
        gap: 10,
    },
    iconWrap: {
        width: 36,
        height: 36,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    textWrap: {
        flex: 1,
        gap: 1,
    },
    label: {
        fontSize: 13,
        fontWeight: '800',
        letterSpacing: 0.8,
    },
    subLabel: {
        fontSize: 10,
        fontWeight: '600',
        letterSpacing: 0.3,
    },
});
