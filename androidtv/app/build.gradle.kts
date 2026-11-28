plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Sideloaded builds are signed with the key in this folder so a newer APK installs over an older one.
// It is not a secret (the password is in this file). Set SILO_KEYSTORE, SILO_KEYSTORE_PASSWORD,
// SILO_KEY_ALIAS and SILO_KEY_PASSWORD to sign with your own key instead.
val keystorePath = System.getenv("SILO_KEYSTORE") ?: "sideload.keystore"

android {
    namespace = "app.silo.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.silo.tv"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "0.9.0"
    }

    signingConfigs {
        create("sideload") {
            storeFile = file(keystorePath)
            storePassword = System.getenv("SILO_KEYSTORE_PASSWORD") ?: "silo-sideload"
            keyAlias = System.getenv("SILO_KEY_ALIAS") ?: "silo"
            keyPassword = System.getenv("SILO_KEY_PASSWORD") ?: "silo-sideload"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("sideload")
        }
        debug {
            signingConfig = signingConfigs.getByName("sideload")
            applicationIdSuffix = ".debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
    packaging {
        resources.excludes += setOf("META-INF/*.kotlin_module", "META-INF/AL2.0", "META-INF/LGPL2.1")
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.tv:tv-material:1.0.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")

    val media3 = "1.5.1"
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-exoplayer-hls:$media3")
    implementation("androidx.media3:media3-ui:$media3")
    implementation("androidx.media3:media3-datasource-okhttp:$media3")

    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("io.coil-kt:coil-compose:2.7.0")
    implementation("com.google.zxing:core:3.5.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
}
