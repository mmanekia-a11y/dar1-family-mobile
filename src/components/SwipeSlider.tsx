import React, { useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    Animated,
    PanResponder,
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
    const swipeThreshold = width - BUTTON_SIZE - TRACK_PADDING * 2;

    const panResponder = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponder: () => true,
            onPanResponderMove: (_, gestureState) => {
                const clamped = Math.max(0, Math.min(gestureState.dx, swipeThreshold));
                translateX.setValue(clamped);
            },
            onPanResponderRelease: (_, gestureState) => {
                if (gestureState.dx >= swipeThreshold * 0.85) {
                    Animated.timing(translateX, {
                        toValue: swipeThreshold,
                        duration: 100,
                        useNativeDriver: true,
                    }).start(() => {
                        setTriggered(true);
                        onSwipeComplete();
                        setTimeout(() => {
                            translateX.setValue(0);
                            setTriggered(false);
                        }, 600);
                    });
                } else {
                    Animated.spring(translateX, {
                        toValue: 0,
                        useNativeDriver: true,
                        bounciness: 10,
                    }).start();
                }
            },
        })
    ).current;

    const textOpacity = translateX.interpolate({
        inputRange: [0, swipeThreshold * 0.4],
        outputRange: [1, 0],
        extrapolate: 'clamp',
    });

    return (
        <View style={[styles.track, { width, borderColor: color + '55', backgroundColor: color + '12' }]}>
            {/* Thumb */}
            <Animated.View
                style={[
                    styles.thumb,
                    {
                        width: BUTTON_SIZE,
                        height: BUTTON_SIZE,
                        backgroundColor: triggered ? color + 'cc' : color,
                        transform: [{ translateX }],
                    },
                ]}
                {...panResponder.panHandlers}
            >
                <Icon name={triggered ? 'check' : icon} size={22} color="#fff" />
            </Animated.View>

            {/* Label */}
            <Animated.View style={[styles.labelWrap, { opacity: textOpacity }]} pointerEvents="none">
                <Text style={[styles.label, { color: color }]} numberOfLines={1}>{label}</Text>
            </Animated.View>
        </View>
    );
}

const styles = StyleSheet.create({
    track: {
        height: 60,
        borderRadius: 30,
        borderWidth: 1.5,
        position: 'relative',
        justifyContent: 'center',
        overflow: 'hidden',
    },
    thumb: {
        position: 'absolute',
        left: TRACK_PADDING,
        borderRadius: BUTTON_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.4,
        shadowRadius: 6,
        elevation: 6,
        zIndex: 2,
    },
    labelWrap: {
        ...StyleSheet.absoluteFillObject,
        alignItems: 'center',
        justifyContent: 'center',
        paddingLeft: BUTTON_SIZE + TRACK_PADDING + 4,
        paddingRight: 12,
        zIndex: 1,
    },
    label: {
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 1.2,
        textAlign: 'center',
    },
});
