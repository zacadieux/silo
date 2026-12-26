plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Release signing comes from the environment (GitHub Actions secrets), so the key never lives in the repo.
// Without it, release builds are signed with the debug key.
val keystoreFile = System.getenv("SILO_KEYSTORE")?.let { file(it) }?.takeIf { it.exists() }

android {
    namespace = "com.cadicarp.silo.tv"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.cadicarp.silo.tv"
        minSdk = 23
        targetSdk = 35
        versionCode = (System.getenv("SILO_VERSION_CODE") ?: "1").toInt()
        versionName = "1.3.0"
        // Where the app looks for its own updates; silo-googletv.apk is next to it. The emulator test points it at itself.
        val updates = System.getenv("SILO_UPDATE_URL") ?: "https://github.com/zacadieux/silo/releases/download/androidtv-latest/version.json"
        buildConfigField("String", "UPDATE_URL", "\"$updates\"")
    }

    signingConfigs {
        if (keystoreFile != null) {
            create("release") {
                storeFile = keystoreFile
                storePassword = System.getenv("SILO_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SILO_KEY_ALIAS") ?: "silo"
                keyPassword = System.getenv("SILO_KEY_PASSWORD") ?: System.getenv("SILO_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            // R8 makes the app smaller, and above all quicker to open and smoother to scroll on a small TV box.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2025.12.00")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.tv:tv-material:1.0.1")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.9.4")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")

    val media3 = "1.8.0"
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-exoplayer-hls:$media3")
    implementation("androidx.media3:media3-ui:$media3")
    implementation("androidx.media3:media3-session:$media3")
    implementation("androidx.tvprovider:tvprovider:1.1.0")

    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("io.coil-kt.coil3:coil-compose:3.3.0")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.3.0")
}
