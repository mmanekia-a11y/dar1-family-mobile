import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../contexts/ThemeContext';

type Props = {
    name: string;
    role?: string;
    message: string;
    timestamp: string;
};

export default function ResponderMessageBubble({ name, role, message, timestamp }: Props) {
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <View style={styles.avatar}>
                    <Icon name="shield" size={16} color="#fff" />
                </View>
                <View style={styles.headerText}>
                    <Text style={styles.name}>{name}</Text>
                    {role && <Text style={styles.roleBadge}>{role}</Text>}
                </View>
                <Text style={styles.timestamp}>{timestamp}</Text>
            </View>
            <Text style={styles.message}>{message}</Text>
        </View>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            borderRadius: 12,
            padding: 14,
            borderLeftWidth: 3,
            borderLeftColor: '#10b981',
            marginVertical: 4,
        },
        header: {
            flexDirection: 'row',
            alignItems: 'center',
            marginBottom: 8,
        },
        avatar: {
            width: 28,
            height: 28,
            borderRadius: 14,
            backgroundColor: '#10b981',
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 8,
        },
        headerText: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
        },
        name: {
            fontSize: 13,
            fontWeight: '700',
            color: '#10b981',
        },
        roleBadge: {
            fontSize: 10,
            fontWeight: '600',
            color: '#065f46',
            backgroundColor: 'rgba(16, 185, 129, 0.2)',
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: 4,
            overflow: 'hidden',
        },
        timestamp: {
            fontSize: 10,
            color: colors.textMuted,
        },
        message: {
            fontSize: 14,
            color: colors.text,
            lineHeight: 20,
        },
    });
}
