import React, { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';

// Indeterminate circular spinner — a rotating ring with one bright arc and a
// faint track, built from a single bordered View (no SVG dependency).
export default function CircularSpinner({
    size = 40,
    thickness = 3.5,
    color,
    trackColor = 'rgba(255,255,255,0.12)',
}: {
    size?: number;
    thickness?: number;
    color: string;
    trackColor?: string;
}) {
    const spin = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        const anim = Animated.loop(
            Animated.timing(spin, {
                toValue: 1,
                duration: 850,
                easing: Easing.linear,
                useNativeDriver: true,
            }),
        );
        anim.start();
        return () => anim.stop();
    }, [spin]);

    const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

    return (
        <Animated.View
            style={{
                width: size,
                height: size,
                borderRadius: size / 2,
                borderWidth: thickness,
                borderColor: trackColor,
                borderTopColor: color,
                transform: [{ rotate }],
            }}
        />
    );
}
