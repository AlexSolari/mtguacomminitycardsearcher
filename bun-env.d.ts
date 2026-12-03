declare module '*.svg' {
    const path: `${string}.svg`;
    export = path;
}

declare module '*.jpg' {
    const path: `${string}.jpg`;
    export = path;
}

declare module '*.mp3' {
    const path: `${string}.mp3`;
    export = path;
}

declare module '*.module.css' {
    const classes: { readonly [key: string]: string };
    export = classes;
}

// Plain stylesheets imported for their side effects (bundled by Bun)
declare module '*.css';
