from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import HRFlowable, KeepTogether, Paragraph, SimpleDocTemplate, Spacer


OUTPUT = r"C:\Users\Dark\ai-studyos\output\pdf\nihar-gadhia-resume-ai-studyos.pdf"


def p(text, style):
    return Paragraph(text, style)


def section(title, styles):
    return [Spacer(1, 5), p(title, styles["section"]), HRFlowable(width="100%", thickness=0.6, color=colors.HexColor("#2563EB")), Spacer(1, 3)]


def bullets(items, styles):
    return [p(f'<font color="#2563EB">&#8226;</font> {item}', styles["bullet"]) for item in items]


def main():
    document = SimpleDocTemplate(
        OUTPUT,
        pagesize=A4,
        leftMargin=0.54 * inch,
        rightMargin=0.54 * inch,
        topMargin=0.38 * inch,
        bottomMargin=0.36 * inch,
    )
    base = getSampleStyleSheet()["BodyText"]
    styles = {
        "name": ParagraphStyle("Name", parent=base, alignment=TA_CENTER, fontName="Helvetica-Bold", fontSize=16, leading=18, textColor=colors.HexColor("#111827")),
        "headline": ParagraphStyle("Headline", parent=base, alignment=TA_CENTER, fontName="Helvetica", fontSize=8.8, leading=11, textColor=colors.HexColor("#334155")),
        "contact": ParagraphStyle("Contact", parent=base, alignment=TA_CENTER, fontName="Helvetica", fontSize=7.9, leading=10, textColor=colors.HexColor("#475569")),
        "section": ParagraphStyle("Section", parent=base, fontName="Helvetica-Bold", fontSize=10.3, leading=12, textColor=colors.HexColor("#1D4ED8"), spaceAfter=1),
        "body": ParagraphStyle("Body", parent=base, fontName="Helvetica", fontSize=7.85, leading=10.2, textColor=colors.HexColor("#1F2937")),
        "bullet": ParagraphStyle("Bullet", parent=base, fontName="Helvetica", fontSize=7.7, leading=9.7, leftIndent=7, firstLineIndent=-7, spaceAfter=1, textColor=colors.HexColor("#1F2937")),
        "project": ParagraphStyle("Project", parent=base, fontName="Helvetica-Bold", fontSize=8.4, leading=10.3, textColor=colors.HexColor("#111827")),
    }

    story = [
        p("Nihar Gadhia", styles["name"]),
        p("Software Engineering Intern | Full-Stack Developer", styles["headline"]),
        p("India | +91-7861999127 | nihargadhia91096@gmail.com | github.com/nihargadhia91096-dotcom | ai-studyos.vercel.app", styles["contact"]),
    ]

    story += section("PROFILE", styles)
    story += [p("Computer Science and Artificial Intelligence undergraduate at IIIT Bhopal with hands-on experience building full-stack and AI-enabled web applications. Strong foundation in data structures, algorithms, DBMS, operating systems, and software engineering, with practical experience across React, Node.js, PostgreSQL, Prisma, Clerk, LangChain, and deployment workflows.", styles["body"])]

    story += section("EDUCATION", styles)
    story += [
        p("<b>Indian Institute of Information Technology Bhopal</b> <font color=\"#64748B\">| 2024 - 2028 | Madhya Pradesh, India</font>", styles["body"]),
        p("Bachelor of Technology, Computer Science and Artificial Intelligence. Relevant coursework: Data Structures and Algorithms, DBMS, OOP, Software Engineering, Web Development, Networks, Operating Systems, Compiler Design, Data Mining and Warehousing.", styles["body"]),
        Spacer(1, 2),
        p("<b>Modi School, Rajkot</b> <font color=\"#64748B\">| Class XII (2024): 77.2% | Class X (2022): 89.50% | Gujarat, India</font>", styles["body"]),
    ]

    story += section("TECHNICAL SKILLS", styles)
    story += [
        p("<b>Languages:</b> C++, Python, JavaScript, TypeScript, SQL, Bash", styles["body"]),
        p("<b>Web and Backend:</b> React.js, Vite, Node.js, Express.js, Next.js, FastAPI, REST APIs, HTML5, CSS3, Tailwind CSS, Redux Toolkit, React Router, Context API", styles["body"]),
        p("<b>AI and Data:</b> Google Gemini API, LangChain, RAG, embeddings, ChromaDB, PostgreSQL, MySQL, Prisma ORM, PDF text extraction and chunking", styles["body"]),
        p("<b>Cloud and Tools:</b> Docker, Docker Compose, Nginx, Vercel, Render, Neon, Clerk, Git, GitHub, Postman, Cloudinary", styles["body"]),
        p("<b>Concepts:</b> Authentication, role-based access control, responsive design, state management, data structures and algorithms, DBMS, operating systems", styles["body"]),
    ]

    story += section("PROJECTS", styles)
    ai_studyos = [
        p("AI StudyOS <font color=\"#2563EB\">| GitHub | Live Demo</font>", styles["project"]),
        *bullets([
            "Built and deployed an AI study assistant where authenticated users upload PDFs, ask document-grounded questions, and retain study conversations.",
            "Developed a React and Vite frontend with a Node.js and Express REST API, Clerk authentication, Prisma ORM, and PostgreSQL persistence.",
            "Implemented a retrieval-augmented generation pipeline using PDF parsing, text chunking, Gemini embeddings and chat, LangChain, and ChromaDB semantic search.",
            "Containerized the local stack with Docker and Nginx, then deployed the frontend to Vercel and the API to Render.",
        ], styles),
    ]
    pm_system = [
        p("Project Management System <font color=\"#2563EB\">| GitHub | Live Demo</font>", styles["project"]),
        *bullets([
            "Built a full-stack project management application for creating workspaces and projects, assigning tasks, tracking progress, and collaborating through a responsive interface.",
            "Implemented secure authentication and authorization with JWT, protected routes, role-based access control, and bcrypt password hashing.",
            "Designed RESTful APIs with Node.js, Express.js, PostgreSQL, and Prisma ORM; built the frontend with React, Redux Toolkit, Tailwind CSS, and Cloudinary.",
        ], styles),
    ]
    story += [KeepTogether(ai_studyos), Spacer(1, 2), KeepTogether(pm_system)]

    story += section("COMPETITIVE PROGRAMMING AND ACHIEVEMENTS", styles)
    story += bullets([
        "Solved 500+ data structures and algorithms problems across LeetCode, Codeforces, and CodeChef, covering arrays, strings, trees, graphs, dynamic programming, greedy algorithms, heaps, and recursion.",
        "CodeChef 2 Star with a maximum rating of 1490; achieved a maximum Codeforces rating of 1203.",
        "Secured Global Rank 272 in CodeChef Starters 250 and All India Rank 15,000 in JEE Advanced 2024.",
    ], styles)

    document.build(story)


if __name__ == "__main__":
    main()
