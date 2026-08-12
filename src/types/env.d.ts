declare module '@env' {
    export const GOOGLE_MAPS_API_KEY: string;
    export const CLAUDE_API_KEY: string;
}

declare module '*.png' {
    const value: number;
    export default value;
}

declare module '*.jpg' {
    const value: number;
    export default value;
}
