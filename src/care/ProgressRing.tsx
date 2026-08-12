import React from 'react';
import { View } from 'react-native';

/**
 * Segmented circular progress ring — no SVG dependency.
 *
 * Each segment lives in its own full-size, center-aligned container that is
 * rotated about the ring's centre, so positions are correct by construction
 * (no transform-origin math). The first `round(progress% × segments)` segments
 * use `color`; the rest use `trackColor`.
 */
export default function ProgressRing({
    size = 156,
    segments = 32,
    thickness = 6,
    length = 16,
    pad = 6,
    progress = 0, // 0–100
    color,
    trackColor,
    children,
}: {
    size?: number;
    segments?: number;
    thickness?: number;
    length?: number;
    pad?: number;
    progress?: number;
    color: string;
    trackColor: string;
    children?: React.ReactNode;
}) {
    const pct = Math.max(0, Math.min(100, progress));
    const filled = Math.round((pct / 100) * segments);

    return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
            {Array.from({ length: segments }).map((_, i) => {
                const angle = (i / segments) * 360;
                const on = i < filled;
                return (
                    <View
                        key={i}
                        pointerEvents="none"
                        style={{
                            position: 'absolute',
                            width: size,
                            height: size,
                            alignItems: 'center',
                            transform: [{ rotate: `${angle}deg` }],
                        }}>
                        <View
                            style={{
                                width: thickness,
                                height: length,
                                marginTop: pad,
                                borderRadius: thickness / 2,
                                backgroundColor: on ? color : trackColor,
                            }}
                        />
                    </View>
                );
            })}
            <View style={{ alignItems: 'center', justifyContent: 'center' }}>{children}</View>
        </View>
    );
}
