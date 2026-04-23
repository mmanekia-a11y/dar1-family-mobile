import React, { useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    Animated,
    PanResponder,
    Vibration,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';

const BUTTON_SIZE = 52;
const TRACK_PADDING = 4;

interface Props {
    label: string;
    icon: string;
    color: string;
    width: number;
    onSwipeComplete: () => void;
}

export default function SwipeSlider({ label, icon, color, width, onSwipeComplete }: Props) {
    const [triggered, setTriggered] = useState(false);
    const translateX = useRef(new Animated.Value(0)).current;
    const fillProgress = useRef(new Animated.Value(0)).current;
    const swipeThreshold = width - BUTTON_SIZE - TRACK_PADDING * 2;

    const fillWidth = fillProgress.interpolate({
        inputRange: [0, 1],
        outputRange: [BUTTON_SIZE + TRACK_PADDING * 2, width],
        extrapolate: 'clamp',
    });

    const textOpacity = fillProgress.interpolate({
        inputRange: [0, 0.45],
        outputRange: [1, 0],
        extrapolate: 'clamp',
    });

    const springBack = () => {
        Animated.parallel([
            Animated.spring(translateX, { toValue: 0, useNativeDriver: true, bounciness: 10 }),
            Animated.spring(fillProgress, { toValue: 0, useNativeDriver: false, bounciness: 10 }),
        ]).start();
    };

    const panResponder = useRef(
        PanResponder.create({
            // ── DO NOT use Capture variants ───────────────────────────────────────
            // Capture fires before the ScrollView and steals ALL touches, blocking
            // vertical scrolling. Instead we use the non-capture (bubble) variants
            // and only claim the gesture when the user is clearly moving horizontally.

            // Only claim the gesture when horizontal movement dominates.
            onMoveShouldSetPanResponder: (_, gs) => {
                const absX = Math.abs(gs.dx);
                const absY = Math.abs(gs.dy);
                // Require at least 6px of horizontal movement AND more horizontal
                // than vertical before we take ownership away from the ScrollView.
                return absX > 6 && absX > absY * 1.5;
            },

            // Once we own the gesture don't give it back (prevents ScrollView from
            // reclaiming it mid-swipe when the user angles their finger slightly).
            onPanResponderTerminationRequest: () => false,

            onPanResponderMove: (_, gs) => {
                const clamped = Math.max(0, Math.min(gs.dx, swipeThreshold));
                translateX.setValue(clamped);
                fillProgress.setValue(clamped / swipeThreshold);
            },

            onPanResponderRelease: (_, gs) => {
                if (gs.dx >= swipeThreshold * 0.85) {
                    Vibration.vibrate(50);
                    Animated.parallel([
                        Animated.timing(translateX, { toValue: swipeThreshold, duration: 80, useNativeDriver: true }),
                        Animated.timing(fillProgress, { toValue: 1, duration: 80, useNativeDriver: false }),
                    ]).start(() => {
                        setTriggered(true);
                        onSwipeComplete();
                        setTimeout(() => {
                            Animated.parallel([
                                Animated.spring(translateX, { toValue: 0, useNativeDriver: true, bounciness: 8 }),
                                Animated.spring(fillProgress, { toValue: 0, useNativeDriver: false, bounciness: 8 }),
                            ]).start(() => setTriggered(false));
                        }, 600);
                    });
                } else {
                    springBack();
                }
            },

            onPanResponderTerminate: () => springBack(),
        })
    ).current;

    return (
        <View
            style={[styles.track, { width, borderColor: color + '40', backgroundColor: color + '0D' }]}
            {...panResponder.panHandlers}
        >
            {/* Fill bar */}
            <Animated.View
                pointerEvents="none"
                style={[styles.fill, { width: fillWidth, backgroundColor: color + '28' }]}
            />

            {/* Label */}
            <Animated.View style={[styles.labelWrap, { opacity: textOpacity }]} pointerEvents="none">
                <Text style={[styles.label, { color: color + 'CC' }]} numberOfLines={1}>{label}</Text>
            </Animated.View>

            {/* End chevron */}
            <Icon name="chevron-right" size={20} color={color + '50'} style={styles.endIcon} />

            {/* Thumb */}
            <Animated.View
                style={[
                    styles.thumb,
                    {
                        width: BUTTON_SIZE,
                        height: BUTTON_SIZE,
                        backgroundColor: triggered ? color + 'CC' : color,
                        shadowColor: color,
                        transform: [{ translateX }],
                    },
                ]}
            >
                <Icon name={triggered ? 'check' : icon} size={22} color="#fff" />
            </Animated.View>
        </View>
    );
}

const styles = StyleSheet.create({
    track: {
        height: 60,
        borderRadius: 30,
        borderWidth: 1,
        overflow: 'hidden',
        justifyContent: 'center',
        margin: 5
    },
    fill: {
        position: 'absolute',
        left: 0,
        top: 0,
        bottom: 0,
        borderRadius: 30,
    },
    thumb: {
        position: 'absolute',
        left: TRACK_PADDING,
        borderRadius: BUTTON_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        shadowOffset: { width: 0, height: 0 },
        shadowOpacity: 0.7,
        shadowRadius: 10,
        elevation: 8,
        zIndex: 2,
    },
    labelWrap: {
        ...StyleSheet.absoluteFillObject,
        alignItems: 'center',
        justifyContent: 'center',
        paddingLeft: BUTTON_SIZE + TRACK_PADDING + 4,
        paddingRight: 28,
        zIndex: 1,
    },
    label: {
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 1.1,
        textAlign: 'center',
    },
    endIcon: {
        position: 'absolute',
        right: 14,
        zIndex: 1,
    },
});
